package authharness_test

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
)

// A teacher's first assignment is the portal default, not the scope of
// every notice. Only B contains the author and the family in this fixture.
func TestDedicatedNoticePeerAvatars(t *testing.T) {
	lab := newBusinessLab(t)
	f := privateMediaInGarden(t, lab.open())
	g, h := f.garden, f.h
	kg, classB := g.kg.ID, f.tc.ClassID
	classA := &domain.Class{KindergartenID: kg, Name: "First assignment"}
	require.NoError(t, h.DB.Create(classA).Error)
	t.Cleanup(func() { h.HardDelete(t, classA, "id=?", classA.ID) })

	oid := uniqueOpenID("notice-peer")
	viewer := seedMember(t, h, g.app("teacher"), oid, memberRole{"teacher", g.kg}).ID
	g.member(viewer, "teacher", "13800000014")
	assign := func(class uint64) *domain.ClassTeacher {
		t.Helper()
		link := &domain.ClassTeacher{UserID: viewer, ClassID: class, Title: domain.TeacherTitleAssistant, Status: 1}
		require.NoError(t, h.DB.Create(link).Error)
		t.Cleanup(func() { h.HardDelete(t, link, "id=?", link.ID) })
		return link
	}
	assign(classA.ID)
	second := assign(classB)
	viewerCtx := mediaContext(t, g, "teacher", oid)
	tc, err := f.teacher.ResolveContext(viewerCtx, viewer, kg)
	require.NoError(t, err)
	require.Equal(t, classA.ID, tc.ClassID)
	require.NotEqual(t, classB, tc.ClassID)
	t.Cleanup(func() {
		require.NoError(t, h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE kindergarten_id=?", kg).Error)
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_consents WHERE kindergarten_id=?", kg).Error)
	})
	token := g.login("teacher", oid).Token
	consent := func(session string) {
		t.Helper()
		expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/common/consent", session, map[string]string{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)
	}
	consent(token)
	upload := func(role, session, name string) string {
		t.Helper()
		consent(session)
		file := f.upload(t, role, "avatar")
		expectBusiness(t, h.PutJSONWithToken(t, "/api/v1/common/user/profile", session, map[string]string{"nickname": name}), 200, nil)
		expectBusiness(t, h.PutJSONWithToken(t, "/api/v1/common/user/avatar", session, map[string]string{"avatar": file.FileURL}), 200, nil)
		return file.FileURL
	}
	staffKey := upload("teacher", f.teacherLogin.Token, "StaffB")
	familyKey := upload("parent", f.parentLogin.Token, "ParentB")
	require.True(t, staffKey != "" && familyKey != "" && staffKey != familyKey, "expected two independent private uploads")
	now := time.Now()
	notice := &domain.Notice{KindergartenID: kg, ClassID: classB, CreatorID: f.tc.UserID, Category: domain.NoticeCategoryOther, Title: "Class B", Content: "Synthetic", Status: domain.NoticeStatusPublished, PublishedAt: &now}
	require.NoError(t, h.DB.Create(notice).Error)
	t.Cleanup(func() { h.HardDelete(t, notice, "id=?", notice.ID) })
	target := func(t *testing.T, class uint64) {
		t.Helper()
		row := &domain.NoticeTarget{NoticeID: notice.ID, KindergartenID: kg, ClassID: class}
		require.NoError(t, h.DB.Create(row).Error)
		t.Cleanup(func() { h.HardDelete(t, row, "id=?", row.ID) })
	}
	target(t, classB)
	detail := fmt.Sprintf("/api/v1/teacher/notices/%d", notice.ID)
	setB := func(t *testing.T, status int) {
		t.Helper()
		result := h.DB.Model(&domain.ClassTeacher{}).Where("id=? AND user_id=? AND class_id=?", second.ID, viewer, classB).UpdateColumn("status", status)
		require.NoError(t, result.Error)
		require.EqualValues(t, 1, result.RowsAffected)
	}
	for _, peer := range []struct{ name, path, key string }{
		{"creator", detail, staffKey},
		{"receipt", detail + "/read-status?status=unread", familyKey},
	} {
		read := func(t *testing.T, session string, status int, signed bool) {
			t.Helper()
			var data struct {
				ID      uint64
				Creator struct {
					ID               uint64
					Nickname, Avatar string
				}
				NoticeID uint64 `json:"notice_id"`
				Total    int
				List     []struct {
					UserID     uint64 `json:"user_id"`
					ParentName string `json:"parent_name"`
					Avatar     string
				}
			}
			start := time.Now()
			res := h.Get(t, peer.path, session)
			end := time.Now()
			expectBusiness(t, res, status, &data)
			if !signed {
				body := strings.ToLower(string(res.Body))
				require.False(t, strings.Contains(body, "signature=") || strings.Contains(body, "private/") || strings.Contains(body, "private%2f"), "non-visible peer received a private media address")
				require.True(t, data.Creator.Avatar == "")
				for _, row := range data.List {
					require.True(t, row.Avatar == "")
				}
				return
			}
			var avatar string
			if peer.path == detail {
				require.Equal(t, notice.ID, data.ID)
				require.Equal(t, f.tc.UserID, data.Creator.ID)
				require.Equal(t, "StaffB", data.Creator.Nickname)
				avatar = data.Creator.Avatar
			} else {
				require.Equal(t, notice.ID, data.NoticeID)
				require.Equal(t, 1, data.Total)
				require.Len(t, data.List, 1)
				require.Equal(t, f.pc.UserID, data.List[0].UserID)
				require.Equal(t, "ParentB", data.List[0].ParentName)
				avatar = data.List[0].Avatar
			}
			require.True(t, avatar != "", "missing signed class B %s avatar", peer.name)
			growthPhotoExpiry(t, avatar, peer.key, "", start, end)
		}
		t.Run(peer.name+"-primary-B", func(t *testing.T) {
			read(t, f.teacherLogin.Token, 200, true)
		})
		t.Run(peer.name+"-second-B", func(t *testing.T) {
			read(t, token, 200, true)
		})
		t.Run(peer.name+"-assignment-lost-before-signing", func(t *testing.T) {
			lab.beforeMedia = func() {
				lab.beforeMedia = nil
				setB(t, 0)
				t.Cleanup(func() { setB(t, 1) })
			}
			t.Cleanup(func() { lab.beforeMedia = nil })
			read(t, token, 200, false)
			require.Nil(t, lab.beforeMedia, "expected a media recheck")
			read(t, token, 404, false)
		})
		t.Run(peer.name+"-other-target-only", func(t *testing.T) {
			// The same published notice also targets A. Having access through A
			// must not expose members whose only connection is the lost B target.
			target(t, classA.ID)
			setB(t, 0)
			t.Cleanup(func() { setB(t, 1) })
			read(t, token, 200, false)
		})
	}
}
