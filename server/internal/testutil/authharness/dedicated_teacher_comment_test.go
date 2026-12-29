package authharness_test

import (
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
)

// A family reply stays in the thread when its author loses the link to
// this child. A sibling elsewhere in the garden must not replace that child.
func TestDedicatedTeacherCommentAudience(t *testing.T) {
	lab := newBusinessLab(t)
	f := privateMediaInGarden(t, lab.open())
	h, child, uid := f.h, f.pc.CurrentStudent, f.pc.UserID
	_, err := h.Auth.RecordConsent(f.teacherCtx, f.tc.UserID, service.CurrentPrivacyPolicyVersion, "teacher", "", "")
	require.NoError(t, err)
	_, err = h.Auth.RecordConsent(f.parentCtx, uid, service.CurrentPrivacyPolicyVersion, "parent", "", "")
	require.NoError(t, err)
	t.Cleanup(func() {
		require.NoError(t, h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE kindergarten_id=?", child.KindergartenID).Error)
	})
	expectBusiness(t, h.PutJSONWithToken(t, "/api/v1/common/user/profile", f.parentLogin.Token, map[string]string{"nickname": "family"}), 200, nil)
	avatar := f.upload(t, "parent", "avatar")
	_, err = h.Auth.UpdateAvatar(f.parentCtx, uid, avatar.FileURL)
	require.NoError(t, err)
	sibling := seedSupportChild(t, h, f.garden.kg, uid, "other-child")
	require.NotEqual(t, child.ClassID, sibling.ClassID)

	log := &domain.GrowthDailyLog{KindergartenID: child.KindergartenID, ClassID: child.ClassID, CreatorID: f.tc.UserID, Date: time.Now(), Content: "log", TargetType: 1, SyncToFeed: true}
	require.NoError(t, h.DB.Create(log).Error)
	t.Cleanup(func() { h.HardDelete(t, log, "id=?", log.ID) })
	root := &domain.GrowthComment{LogID: log.ID, UserID: f.tc.UserID, Content: "root"}
	require.NoError(t, h.DB.Create(root).Error)
	t.Cleanup(func() { h.HardDelete(t, &domain.GrowthComment{}, "log_id=?", log.ID) })
	reply := &domain.GrowthComment{LogID: log.ID, UserID: uid, Content: "family-reply", ParentID: &root.ID}
	require.NoError(t, h.DB.Create(reply).Error)
	path := fmt.Sprintf("/api/v1/teacher/growth/logs/%d/comments", log.ID)
	read := func(t *testing.T, studentName string) {
		t.Helper()
		start := time.Now()
		var data directoryResult
		expectBusiness(t, h.Get(t, path, f.teacherLogin.Token), 200, &data)
		require.Len(t, data.List, 1)
		require.Equal(t, root.Content, data.List[0].Content)
		require.Len(t, data.List[0].Replies, 1)
		r := data.List[0].Replies[0]
		require.Equal(t, reply.ID, r.ID)
		require.Equal(t, reply.Content, r.Content)
		require.Equal(t, studentName, r.User.StudentName)
		if studentName != "" {
			require.Equal(t, "family", r.User.Nickname)
			require.Equal(t, string(domain.RelationMother), r.User.Relation)
			growthPhotoExpiry(t, r.User.Avatar, avatar.FileURL, "", start, time.Now())
		} else {
			require.Empty(t, r.User.Relation)
			require.Empty(t, r.User.Nickname)
			require.True(t, r.User.Avatar == "", "unexpected family avatar")
		}
	}
	t.Run("current-link", func(t *testing.T) { read(t, child.Name) })
	require.NoError(t, h.DB.Where("user_id=? AND student_id=?", uid, child.ID).Delete(&domain.StudentParent{}).Error)
	t.Run("other-class-only", func(t *testing.T) { read(t, "") })

	// The sibling now attends the class but the individual log was sent
	// only to the child whose relationship was removed.
	require.NoError(t, h.DB.Model(sibling).Update("class_id", child.ClassID).Error)
	target := &domain.GrowthLogStudent{LogID: log.ID, StudentID: child.ID}
	require.NoError(t, h.DB.Create(target).Error)
	t.Cleanup(func() { h.HardDelete(t, &domain.GrowthLogStudent{}, "log_id=?", log.ID) })
	require.NoError(t, h.DB.Model(log).Update("target_type", 2).Error)
	t.Run("not-a-recipient", func(t *testing.T) { read(t, "") })
	second := &domain.GrowthLogStudent{LogID: log.ID, StudentID: sibling.ID}
	require.NoError(t, h.DB.Create(second).Error)
	t.Run("named-sibling", func(t *testing.T) { read(t, sibling.Name) })
	require.NoError(t, h.DB.Delete(second).Error)
	t.Run("recipient-removed", func(t *testing.T) { read(t, "") })
	require.NoError(t, h.DB.Model(log).Update("target_type", 1).Error)
	t.Run("class-again", func(t *testing.T) { read(t, sibling.Name) })
	require.NoError(t, h.DB.Model(&domain.DedicatedContact{}).
		Where("kindergarten_id=? AND user_id=?", child.KindergartenID, uid).Update("auth_version", 2).Error)
	t.Run("new-membership", func(t *testing.T) { read(t, "") })
}

// A former class teacher can still have an active profile in this garden.
func TestDedicatedTeacherCommentStaffAssignment(t *testing.T) {
	g, _ := newFamilyDirectory(t)
	h := g.h
	oid := uniqueOpenID("comment-viewer")
	uid := seedMember(t, h, g.app("teacher"), oid, memberRole{"teacher", g.kg}).ID
	g.member(uid, "teacher", uniquePhone())
	assignment := &domain.ClassTeacher{UserID: uid, ClassID: g.child.ClassID, Status: 1, Title: domain.TeacherTitleAssistant}
	require.NoError(t, h.DB.Create(assignment).Error)
	t.Cleanup(func() { h.HardDelete(t, assignment, "id=?", assignment.ID) })
	token := g.login("teacher", oid).Token
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/common/consent", token, map[string]any{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)
	path := fmt.Sprintf("/api/v1/teacher/growth/logs/%d/comments", g.log)
	read := func(t *testing.T, want directoryPerson) {
		t.Helper()
		var data directoryResult
		expectBusiness(t, h.Get(t, path, token), 200, &data)
		require.Len(t, data.List, 1)
		require.Equal(t, g.parent, data.List[0].User.Nickname)
		require.Len(t, data.List[0].Replies, 1)
		reply := data.List[0].Replies[0]
		require.Equal(t, "teacher-reply", reply.Content)
		require.Equal(t, want, reply.User)
	}
	t.Run("assigned", func(t *testing.T) {
		read(t, directoryPerson{Nickname: g.teacher, Avatar: directoryURL + g.teacher})
	})
	require.NoError(t, h.DB.Model(&domain.ClassTeacher{}).
		Where("user_id=? AND class_id=?", g.teacherID, g.child.ClassID).Update("status", 0).Error)
	t.Run("no-longer-assigned", func(t *testing.T) { read(t, directoryPerson{}) })
}
