package authharness_test

import (
	"fmt"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
)

// TC-DMP-0003/0017. The selected child's private edit form needs the
// existing photo after withdrawal. An omitted media ID means keep it.
func TestDedicatedWithdrawnTaskPhoto(t *testing.T) {
	lab := newBusinessLab(t)
	f := privateMediaInGarden(t, lab.open())
	h, g, sid := f.h, f.garden, f.pc.CurrentStudent.ID
	oid := uniqueOpenID("task-family")
	peer := seedMember(t, h, g.app("parent"), oid, memberRole{"parent", g.kg}).ID
	g.member(peer, "parent", "13800000016")
	link := &domain.StudentParent{UserID: peer, StudentID: sid, Relation: domain.RelationFather}
	require.NoError(t, h.DB.Create(link).Error)
	t.Cleanup(func() {
		h.HardDelete(t, link, "id=?", link.ID)
	})
	peerCtx := mediaContext(t, g, "parent", oid)
	_, err := h.Auth.RecordConsent(peerCtx, peer, service.CurrentPrivacyPolicyVersion, "parent", "", "")
	require.NoError(t, err)
	_, err = h.Auth.RecordConsent(f.parentCtx, f.pc.UserID, service.CurrentPrivacyPolicyVersion, "parent", "", "")
	require.NoError(t, err)
	_, err = h.Auth.RecordConsent(f.teacherCtx, f.tc.UserID, service.CurrentPrivacyPolicyVersion, "teacher", "", "")
	require.NoError(t, err)
	token := g.login("parent", oid).Token
	photo := f.upload(t, "parent", "task")
	var task, submitted struct{ ID uint64 }
	in := service.TeacherTaskInput{Title: "本周期图文记录", LearningLink: "合成记录", TargetStudentID: sid}
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/teacher/tasks", f.teacherLogin.Token, in), 201, &task)
	require.NotZero(t, task.ID)
	t.Cleanup(func() {
		// Only a soft-deleted fixture task may have its history removed.
		require.NoError(t, h.DB.Delete(&domain.ParentTask{}, task.ID).Error)
		h.HardDelete(t, &domain.Message{}, "kindergarten_id=? AND reference_id=? AND type=?", g.kg.ID, task.ID, domain.MessageTypeTask)
		for _, m := range []any{&domain.TaskCheckInRevision{}, &domain.TaskCheckIn{}, &domain.TaskCheckInState{}, &domain.TaskReadMark{}} {
			h.HardDelete(t, m, "task_id=?", task.ID)
		}
		h.HardDelete(t, &domain.ParentTask{}, "id=?", task.ID)
	})
	path := fmt.Sprintf("/api/v1/parent/tasks/%d", task.ID)
	qs := studentQuery(sid)
	expectBusiness(t, h.PostJSONWithToken(t, path+"/checkin"+qs, f.parentLogin.Token, gin.H{"media_file_id": photo.ID}), 201, &submitted)
	require.NotZero(t, submitted.ID)
	endpoint := fmt.Sprintf("/api/v1/parent/tasks/checkins/%d", submitted.ID)
	detail := func(who string, version int, withdrawn bool) {
		t.Helper()
		var result struct {
			Current struct {
				ID        uint64
				Version   int
				Withdrawn bool
				Media     uint64 `json:"media_file_id"`
				URL       string `json:"media_url"`
			} `json:"current_checkin"`
		}
		start := time.Now()
		expectBusiness(t, h.Get(t, path+qs, who), 200, &result)
		row := result.Current
		require.Equal(t, submitted.ID, row.ID)
		require.Equal(t, version, row.Version)
		require.Equal(t, withdrawn, row.Withdrawn)
		require.Equal(t, photo.ID, row.Media)
		growthPhotoExpiry(t, row.URL, photo.FileURL, "", start, time.Now())
	}
	detail(token, 1, false)
	expectBusiness(t, h.Do(t, "DELETE", endpoint+qs+"&version=1", f.parentLogin.Token, nil), 200, nil)
	detail(token, 2, true)
	detail(f.parentLogin.Token, 2, true)

	// The family can edit this submission, but it is still withdrawn everywhere else.
	var rows struct {
		List []struct {
			ID  uint64
			URL string `json:"media_url"`
		}
	}
	staff := fmt.Sprintf("/api/v1/teacher/tasks/%d/checkins", task.ID)
	expectBusiness(t, h.Get(t, staff, f.teacherLogin.Token), 200, &rows)
	require.Len(t, rows.List, 1)
	require.Equal(t, submitted.ID, rows.List[0].ID)
	require.Empty(t, rows.List[0].URL)
	expectBusiness(t, h.Get(t, staff+"?status=pending", f.teacherLogin.Token), 200, &rows)
	require.Empty(t, rows.List)
	expectBusiness(t, h.Get(t, "/api/v1/parent/tasks/public-wall"+qs, token), 200, &rows)
	require.Empty(t, rows.List)
	expectBusiness(t, h.Get(t, path+studentQuery(sid+10000), token), 403, nil)

	// Even when the record is visible the file must have the right purpose.
	setPurpose := func(biz string) {
		t.Helper()
		require.EqualValues(t, 1, h.DB.Model(&domain.File{}).Where("id=?", photo.ID).Update("biz_type", biz).RowsAffected)
	}
	setPurpose("leave")
	var unavailable struct {
		Current struct {
			ID  uint64
			URL string `json:"media_url"`
		} `json:"current_checkin"`
	}
	expectBusiness(t, h.Get(t, path+qs, token), 200, &unavailable)
	require.Equal(t, submitted.ID, unavailable.Current.ID)
	require.Empty(t, unavailable.Current.URL)
	setPurpose("task")

	expectBusiness(t, h.PostJSONWithToken(t, endpoint+"/resubmit"+qs, token, gin.H{"version": 2, "content": "补充说明"}), 200, nil)
	detail(token, 3, false)
	var checkin domain.TaskCheckIn
	require.NoError(t, h.DB.First(&checkin, submitted.ID).Error)
	require.Nil(t, checkin.WithdrawnAt)
	require.Equal(t, photo.ID, checkin.MediaFileID)
	require.Equal(t, photo.FileURL, checkin.MediaURL)
	require.Equal(t, "补充说明", checkin.Content)
}
