package authharness_test

import (
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
)

// TC-DMP-0003/0014: the reader still owns the class. Only the other
// person's relationship to the child or class changes.
func TestDedicatedCurrentLabels(t *testing.T) {
	lab := newBusinessLab(t)
	g := lab.open()
	f := privateMediaInGarden(t, g)
	h, kg, class := lab.h, g.kg.ID, f.tc.ClassID
	viewer, parent := f.teacherLogin.Token, f.pc.UserID
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/common/consent", viewer,
		map[string]any{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)
	changeOne := func(t *testing.T, update func(*gorm.DB) *gorm.DB) {
		t.Helper()
		require.NoError(t, h.DB.Transaction(func(tx *gorm.DB) error {
			result := update(tx)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return fmt.Errorf("expected one synthetic relationship, changed %d", result.RowsAffected)
			}
			return nil
		}))
	}
	setName := func(t *testing.T, token, name string) {
		t.Helper()
		var saved struct{ Nickname string }
		expectBusiness(t, h.PutJSONWithToken(t, "/api/v1/common/user/profile", token,
			map[string]string{"nickname": name}), 200, &saved)
		require.Equal(t, name, saved.Nickname)
	}
	read := func(t *testing.T, path string, out any) {
		t.Helper()
		expectBusiness(t, h.Get(t, "/api/v1/teacher"+path, viewer), 200, out)
	}
	now := time.Now()

	t.Run("leave", func(t *testing.T) {
		sibling := seedSupportChild(t, h, g.kg, parent, "同班手足")
		require.EqualValues(t, 1, h.DB.Model(sibling).Update("class_id", class).RowsAffected)
		t.Cleanup(func() {
			require.NoError(t, h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE kindergarten_id=? AND user_id=?", kg, parent).Error)
		})
		seed := func(sid uint64, reason string) uint64 {
			t.Helper()
			row := &domain.LeaveRequest{KindergartenID: kg, ClassID: class, StudentID: sid, ApplicantID: parent,
				StartDate: now, EndDate: now, Days: 1, LeaveType: "sick", Reason: reason, EmergencyContact: "{}", Status: domain.LeaveStatusPending}
			require.NoError(t, h.DB.Create(row).Error)
			t.Cleanup(func() { h.HardDelete(t, row, "id=?", row.ID) })
			return row.ID
		}
		first := seed(f.pc.CurrentStudent.ID, "原申请正文")
		second := seed(sibling.ID, "手足申请正文")
		reasons := map[uint64]string{first: "原申请正文", second: "手足申请正文"}
		check := func(stage, firstName, secondName string) {
			want := map[uint64]string{first: firstName, second: secondName}
			for _, path := range []string{"/home/todos", "/messages"} {
				t.Run(stage+path, func(t *testing.T) {
					var page struct {
						List []struct {
							Reference                   uint64 `json:"reference_id"`
							Title, Description, Content string
							Extra                       struct {
								Name string `json:"applicant_name"`
							}
						}
					}
					read(t, path, &page)
					got := map[uint64]string{}
					for _, row := range page.List {
						if _, ok := want[row.Reference]; !ok {
							continue
						}
						require.Contains(t, row.Description+row.Content, reasons[row.Reference])
						got[row.Reference] = row.Title
						if path == "/messages" {
							require.Equal(t, want[row.Reference], row.Extra.Name)
						}
					}
					require.Equal(t, map[uint64]string{first: firstName + "提交的请假申请", second: secondName + "提交的请假申请"}, got)
				})
			}
			t.Run(stage+"/list", func(t *testing.T) {
				var page directoryResult
				read(t, "/leaves", &page)
				got := map[uint64]string{}
				for _, row := range page.List {
					require.Equal(t, reasons[row.ID], row.Reason)
					got[row.ID] = row.Applicant.Nickname
				}
				require.Equal(t, want, got)
			})
			t.Run(stage+"/detail", func(t *testing.T) {
				var row directoryResult
				read(t, fmt.Sprintf("/leaves/%d", first), &row)
				require.Equal(t, first, row.ID)
				require.Equal(t, reasons[first], row.Reason)
				require.Equal(t, firstName, row.Applicant.Nickname)
			})
		}
		setName(t, f.parentLogin.Token, "InitialGuardian")
		check("current", "InitialGuardian", "InitialGuardian")
		// Leave the sibling in the same class: a class-level check alone is insufficient.
		changeOne(t, func(tx *gorm.DB) *gorm.DB {
			return tx.Where("student_id=? AND user_id=?", f.pc.CurrentStudent.ID, parent).Delete(&domain.StudentParent{})
		})
		setName(t, f.parentLogin.Token, "SiblingGuardian")
		check("unlinked", "家长", "SiblingGuardian")
	})

	oid := uniqueOpenID("growth-author")
	uid := seedMember(t, h, g.app("teacher"), oid, memberRole{"teacher", g.kg}).ID
	g.member(uid, "teacher", uniquePhone())
	t.Run("growth", func(t *testing.T) {
		other := &domain.Class{KindergartenID: kg, Name: "调入班", Status: 1}
		require.NoError(t, h.DB.Create(other).Error)
		t.Cleanup(func() { h.HardDelete(t, other, "id=?", other.ID) })
		link := &domain.ClassTeacher{UserID: uid, ClassID: class, Title: domain.TeacherTitleAssistant, Status: 1}
		require.NoError(t, h.DB.Create(link).Error)
		t.Cleanup(func() {
			require.NoError(t, h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE kindergarten_id=? AND user_id=?", kg, uid).Error)
			h.HardDelete(t, link, "id=?", link.ID)
		})
		log := &domain.GrowthDailyLog{KindergartenID: kg, ClassID: class, CreatorID: uid, Date: now, Content: "原班成长正文", TargetType: 1, PerformanceTags: "[]"}
		require.NoError(t, h.DB.Create(log).Error)
		t.Cleanup(func() { h.HardDelete(t, log, "id=?", log.ID) })
		token := g.login("teacher", oid).Token
		set := func(name, avatar string) {
			t.Helper()
			setName(t, token, name)
			expectBusiness(t, h.PutJSONWithToken(t, "/api/v1/common/user/avatar", token,
				map[string]string{"avatar": avatar}), 200, nil)
		}
		check := func(stage, name, avatar string) {
			for _, path := range []string{"/growth/logs", fmt.Sprintf("/growth/logs/%d", log.ID)} {
				t.Run(stage+path, func(t *testing.T) {
					var row directoryResult
					read(t, path, &row)
					if path == "/growth/logs" {
						require.Len(t, row.List, 1)
						row = row.List[0]
					}
					require.Equal(t, log.ID, row.ID)
					require.Equal(t, log.Content, row.Content)
					require.Equal(t, name, row.Creator.Nickname)
					require.True(t, avatar == row.Creator.Avatar, "unexpected creator avatar")
				})
			}
		}
		set("InitialAuthor", directoryURL+"before")
		check("current", "InitialAuthor", directoryURL+"before")
		changeOne(t, func(tx *gorm.DB) *gorm.DB {
			return tx.Model(link).Where("user_id=? AND class_id=?", uid, class).Update("class_id", other.ID)
		})
		set("TransferredAuthor", directoryURL+"after")
		check("transferred", "", "")
	})
}
