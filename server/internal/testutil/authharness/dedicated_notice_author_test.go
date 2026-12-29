package authharness_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
)

func TestDedicatedScheduledNoticeAuthorOnlyHTTP(t *testing.T) {
	lab := newBusinessLab(t)
	f := privateMediaInGarden(t, lab.open())
	g, h := f.garden, f.h
	queue := g.scheduledClass(f.teacherLogin, *f.pc.CurrentStudent, f.pc.UserID)
	oid := uniqueOpenID("notice-editor")
	uid := seedMember(t, h, g.app("teacher"), oid, memberRole{"teacher", g.kg}).ID
	g.member(uid, "teacher", "13800000014")
	link := &domain.ClassTeacher{UserID: uid, ClassID: f.tc.ClassID, Title: domain.TeacherTitleAssistant, Status: 1}
	require.NoError(t, h.DB.Create(link).Error)
	t.Cleanup(func() { h.HardDelete(t, link, "id=?", link.ID) })
	author, peer := f.teacherLogin.Token, g.login("teacher", oid).Token
	for _, token := range []string{author, peer} {
		expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/common/consent", token,
			map[string]string{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)
	}

	// A text-only notice must have the same author check as a notice with photos.
	id := queue.create()
	path := fmt.Sprintf("/api/v1/teacher/notices/%d", id)
	type detail struct {
		Status  domain.NoticeStatus
		CanEdit *bool `json:"can_edit"`
	}
	read := func(token, path string) detail {
		t.Helper()
		var data detail
		expectBusiness(t, h.Get(t, path, token), 200, &data)
		return data
	}
	seen := read(peer, path)
	require.Equal(t, domain.NoticeStatusScheduled, seen.Status)
	stable := lab.unchanged(t,
		businessRows{"notices", "id=?", id},
		businessRows{"notice_targets", "notice_id=?", id},
		businessRows{"content_audits", "target_id=? AND target_type='notice'", id},
		businessRows{"miniapp_notice_dispatches", "notice_id=?", id},
	)
	preview := map[string]any{"notice_id": id, "title": "peer edit", "content": "peer", "class_ids": []uint64{f.tc.ClassID}}
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/teacher/notices/preview", peer, preview), 403, nil)
	stable()
	denied := h.PutJSONWithToken(t, path, peer, map[string]any{"title": "peer edit", "status": 0})
	expectBusiness(t, denied, 403, nil)
	stable()
	for _, status := range []int{1, 2} {
		expectBusiness(t, h.PutJSONWithToken(t, path, peer, map[string]any{
			"title": "peer edit", "content": "peer", "class_ids": []uint64{f.tc.ClassID}, "status": status,
			"scheduled_at": time.Now().Add(time.Hour).Format(time.RFC3339),
		}), 403, nil)
		stable()
	}
	require.NotNil(t, seen.CanEdit)
	require.False(t, *seen.CanEdit)
	own := read(author, path)
	require.NotNil(t, own.CanEdit)
	require.True(t, *own.CanEdit)
	for _, want := range []bool{true, false} {
		published, err := queue.repo.PublishScheduledNotice(context.Background(), id, time.Now().Add(2*time.Hour))
		require.NoError(t, err)
		require.Equal(t, want, published)
	}
	published := read(author, path)
	require.Equal(t, domain.NoticeStatusPublished, published.Status)
	require.NotNil(t, published.CanEdit)
	require.False(t, *published.CanEdit)

	// The author can still withdraw a different scheduled notice to a draft.
	// Rescheduling the draft must require review again.
	second := queue.create()
	next := fmt.Sprintf("/api/v1/teacher/notices/%d", second)
	draft := map[string]any{"title": "author edit", "status": 0}
	expectBusiness(t, h.PutJSONWithToken(t, next, author, draft), 200, nil)
	own = read(author, next)
	require.Equal(t, domain.NoticeStatusDraft, own.Status)
	require.NotNil(t, own.CanEdit)
	require.True(t, *own.CanEdit)
	expectBusiness(t, h.Get(t, next, peer), 404, nil)
	preview["notice_id"] = second
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/teacher/notices/preview", peer, preview), 404, nil)
	expectBusiness(t, h.PutJSONWithToken(t, next, peer, draft), 404, nil)
	expectBusiness(t, h.PutJSONWithToken(t, next, author, map[string]any{
		"title": "author edit", "content": "approved after review", "status": 1,
		"class_ids": []uint64{f.tc.ClassID}, "scheduled_at": time.Now().Add(time.Hour).Format(time.RFC3339),
	}), 200, nil)
	pending := read(author, next)
	require.Equal(t, domain.NoticeStatusPending, pending.Status)
	require.NotNil(t, pending.CanEdit)
	require.False(t, *pending.CanEdit)
	require.NoError(t, queue.decide(second, time.Now(), domain.AuditStatusApproved))
	require.Equal(t, domain.NoticeStatusScheduled, read(author, next).Status)
}
