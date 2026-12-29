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

// A change of title in the same class invalidates the old session. An editor
// who signs in again must be able to publish their original draft as shown.
func TestDedicatedNoticeEditAfterAssignmentChange(t *testing.T) {
	lab := newBusinessLab(t)
	f := privateMediaInGarden(t, lab.open())
	g, h := f.garden, f.h
	queue := g.scheduledClass(f.teacherLogin, *f.pc.CurrentStudent, f.pc.UserID)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.NoticeAttachment{}, "notice_id IN (SELECT id FROM notices WHERE kindergarten_id=?)", g.kg.ID)
	})
	const base = "/api/v1/teacher/notices"
	consent := func(token string) {
		t.Helper()
		expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/common/consent", token,
			map[string]string{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)
	}
	author := f.teacherLogin.Token
	consent(author)
	payload := func(ref string, status int) map[string]any {
		return map[string]any{
			"title": "合成草稿", "content": "合成内容", "status": status, "class_ids": []uint64{f.tc.ClassID},
			"attachments": []map[string]any{{"file_url": ref, "file_type": "image"}},
		}
	}
	photo := f.upload(t, "teacher", "notice")
	var created struct{ ID uint64 }
	untargeted := payload(photo.FileURL, 0)
	delete(untargeted, "class_ids")
	expectBusiness(t, h.PostJSONWithToken(t, base, author, untargeted), 201, &created)
	require.NotZero(t, created.ID)
	path := fmt.Sprintf("%s/%d", base, created.ID)

	// A second draft and a loose upload belong to this same author.
	// Neither grants reuse of historical files outside the original notice.
	blank := payload("", 0)
	delete(blank, "attachments")
	var other struct{ ID uint64 }
	expectBusiness(t, h.PostJSONWithToken(t, base, author, blank), 201, &other)
	otherPath := fmt.Sprintf("%s/%d", base, other.ID)
	loose := f.upload(t, "teacher", "notice")

	original := payload(photo.FileURL, 1)
	original["scheduled_at"] = time.Now().Add(time.Hour).Format(time.RFC3339)
	var scheduled struct{ ID uint64 }
	expectBusiness(t, h.PostJSONWithToken(t, base, author, original), 201, &scheduled)
	require.NotZero(t, scheduled.ID)
	require.NoError(t, queue.decide(scheduled.ID, time.Now(), domain.AuditStatusApproved))
	assertRowCount(t, h, &domain.Notice{}, 1, "id=? AND status=?", scheduled.ID, domain.NoticeStatusScheduled)

	var identity domain.UserIdentity
	require.NoError(t, h.DB.Where("user_id=? AND app_id=?", f.tc.UserID, g.app("teacher")).First(&identity).Error)
	require.NoError(t, h.DB.Model(&domain.ClassTeacher{}).Where("class_id=? AND user_id=?", f.tc.ClassID, f.tc.UserID).Update("title", domain.TeacherTitleAssistant).Error)
	require.NoError(t, h.DB.Model(&domain.DedicatedContact{}).Where("kindergarten_id=? AND user_id=? AND role=?", g.kg.ID, f.tc.UserID, "teacher").Update("auth_version", 2).Error)
	require.GreaterOrEqual(t, h.Get(t, path, author).Status, 400)
	fresh := g.login("teacher", identity.OpenID).Token
	consent(fresh)
	type detail struct {
		Status      domain.NoticeStatus
		CanEdit     bool `json:"can_edit"`
		Title       string
		Attachments []struct {
			URL string `json:"file_url"`
		}
	}
	var draft detail
	expectBusiness(t, h.Get(t, path, fresh), 200, &draft)
	require.True(t, draft.CanEdit)
	require.Len(t, draft.Attachments, 1)
	ref := draft.Attachments[0].URL
	require.True(t, strings.Contains(ref, "Signature="))
	preview := payload(ref, 2)
	preview["notice_id"] = created.ID
	expectBusiness(t, h.PostJSONWithToken(t, base+"/preview", fresh, payload(ref, 2)), 400, nil)
	expectBusiness(t, h.PostJSONWithToken(t, base, fresh, preview), 400, nil)
	expectBusiness(t, h.PutJSONWithToken(t, otherPath, fresh, preview), 400, nil)
	otherPreview := payload(ref, 2)
	otherPreview["notice_id"] = other.ID
	expectBusiness(t, h.PostJSONWithToken(t, base+"/preview", fresh, otherPreview), 400, nil)
	loosePreview := payload(loose.FileURL, 2)
	loosePreview["notice_id"] = created.ID
	expectBusiness(t, h.PostJSONWithToken(t, base+"/preview", fresh, loosePreview), 400, nil)
	expectBusiness(t, h.PutJSONWithToken(t, path, fresh, loosePreview), 400, nil)
	assertRowCount(t, h, &domain.Notice{}, 2, "kindergarten_id=? AND status=?", g.kg.ID, domain.NoticeStatusDraft)
	assertRowCount(t, h, &domain.NoticeAttachment{}, 0, "notice_id=?", other.ID)
	var card detail
	expectBusiness(t, h.PostJSONWithToken(t, base+"/preview", fresh, preview), 200, &card)
	require.Len(t, card.Attachments, 1)
	require.True(t, strings.Contains(card.Attachments[0].URL, "Signature="))
	// Withdraw the separate association after preview validation. Only the
	// scheduled card must lose the file, even though this draft still owns it.
	scheduledPreview := payload(ref, 2)
	scheduledPreview["notice_id"] = scheduled.ID
	var scheduledCard detail
	expectBusiness(t, h.PostJSONWithToken(t, base+"/preview", fresh, scheduledPreview), 200, &scheduledCard)
	require.Len(t, scheduledCard.Attachments, 1)
	require.True(t, strings.Contains(scheduledCard.Attachments[0].URL, "Signature="))
	scheduledPath := fmt.Sprintf("%s/%d", base, scheduled.ID)
	expectBusiness(t, h.PutJSONWithToken(t, scheduledPath, fresh, original), 200, nil)
	assertRowCount(t, h, &domain.Notice{}, 1, "id=? AND status=?", scheduled.ID, domain.NoticeStatusPending)
	require.NoError(t, queue.decide(scheduled.ID, time.Now(), domain.AuditStatusApproved))
	assertRowCount(t, h, &domain.Notice{}, 1, "id=? AND status=?", scheduled.ID, domain.NoticeStatusScheduled)
	lab.beforeMedia = func() {
		lab.beforeMedia = nil
		removed := h.DB.Where("notice_id=?", scheduled.ID).Delete(&domain.NoticeAttachment{})
		require.NoError(t, removed.Error)
		require.EqualValues(t, 1, removed.RowsAffected)
	}
	var stale detail
	expectBusiness(t, h.PostJSONWithToken(t, base+"/preview", fresh, scheduledPreview), 200, &stale)
	require.Nil(t, lab.beforeMedia)
	require.Len(t, stale.Attachments, 1)
	require.Empty(t, stale.Attachments[0].URL)
	expectBusiness(t, h.PostJSONWithToken(t, base+"/preview", fresh, scheduledPreview), 400, nil)
	edit := payload(ref, 0)
	edit["title"] = "保留原图"
	expectBusiness(t, h.PutJSONWithToken(t, path, fresh, edit), 200, nil)
	var changed detail
	expectBusiness(t, h.Get(t, path, fresh), 200, &changed)
	require.Equal(t, "保留原图", changed.Title)
	require.Len(t, changed.Attachments, 1)
	require.Equal(t, strings.Split(ref, "?")[0], strings.Split(changed.Attachments[0].URL, "?")[0])
	edit["status"] = 2
	expectBusiness(t, h.PutJSONWithToken(t, path, fresh, edit), 200, nil)
	assertRowCount(t, h, &domain.Notice{}, 1, "id=? AND status=?", created.ID, domain.NoticeStatusPending)
	require.NoError(t, queue.decide(created.ID, time.Now(), domain.AuditStatusApproved))
	var published detail
	expectBusiness(t, h.Get(t, path, fresh), 200, &published)
	require.Equal(t, domain.NoticeStatusPublished, published.Status)
	require.False(t, published.CanEdit)
	require.Len(t, published.Attachments, 1)
	require.True(t, strings.Contains(published.Attachments[0].URL, "Signature="))
	rejected := h.PostJSONWithToken(t, base+"/preview", fresh, preview)
	expectBusiness(t, rejected, 400, nil)
	require.Equal(t, 40012, rejected.EnvelopeCode(t))
}
