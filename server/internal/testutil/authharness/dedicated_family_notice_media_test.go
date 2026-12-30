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

type noticeMediaFixture struct {
	*privateMediaFixture
	lab    *businessLab
	notice *domain.Notice
	target *domain.NoticeTarget
	file   *service.UploadResult
}

func newNoticeMediaFixture(t *testing.T) *noticeMediaFixture {
	t.Helper()
	lab := newBusinessLab(t)
	f := privateMediaInGarden(t, lab.open())
	h, kg := f.h, f.garden.kg
	file := f.upload(t, "teacher", "notice")
	now := time.Now()
	notice := &domain.Notice{
		KindergartenID: kg.ID, CreatorID: f.tc.UserID, ClassID: f.tc.ClassID,
		Category: domain.NoticeCategoryOther, Title: "合成班级通知", Status: domain.NoticeStatusPublished, PublishedAt: &now,
	}
	require.NoError(t, h.DB.Create(notice).Error)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.NoticeAttachment{}, "notice_id=?", notice.ID)
		h.HardDelete(t, &domain.NoticeTarget{}, "notice_id=?", notice.ID)
		h.HardDelete(t, &domain.Notice{}, "id=?", notice.ID)
	})
	target := &domain.NoticeTarget{NoticeID: notice.ID, KindergartenID: kg.ID, ClassID: f.tc.ClassID}
	require.NoError(t, h.DB.Create(target).Error)
	require.NoError(t, h.DB.Create(&domain.NoticeAttachment{NoticeID: notice.ID, FileURL: file.FileURL, FileType: "image"}).Error)
	return &noticeMediaFixture{f, lab, notice, target, file}
}

func (f *noticeMediaFixture) check(t *testing.T, path, token string, status int, signed bool) {
	t.Helper()
	start := time.Now()
	result := f.h.Get(t, path, token)
	var got struct {
		ID          uint64
		Attachments []service.UploadResult
	}
	expectBusiness(t, result, status, &got)
	if status == 200 {
		require.Equal(t, f.notice.ID, got.ID)
	}
	if signed {
		require.Equal(t, 1, len(got.Attachments))
		require.True(t, got.Attachments[0].FileURL != "", "visible notice returned an empty attachment URL")
		growthPhotoExpiry(t, got.Attachments[0].FileURL, f.file.FileURL, "", start, time.Now())
		return
	}
	body := strings.ToLower(string(result.Body))
	require.False(t, strings.Contains(body, "signature=") || strings.Contains(body, "private/") || strings.Contains(body, "private%2f"),
		"private key or signature escaped redaction")
	for _, item := range got.Attachments {
		require.True(t, item.FileURL == "", "unexpected notice attachment address")
	}
}

// Change one synthetic row between the detail query and the real media resolver.
// A second request verifies visibility after the change is already committed.
func (f *noticeMediaFixture) changeBeforeSigning(t *testing.T, path, token, table, field string, id uint64, value, original any, nextStatus int) {
	t.Helper()
	change := func(v any) {
		t.Helper()
		update := f.h.DB.Table(table).Where("id=?", id).UpdateColumn(field, v)
		require.NoError(t, update.Error)
		require.EqualValues(t, 1, update.RowsAffected)
	}
	f.lab.beforeMedia = func() {
		f.lab.beforeMedia = nil
		change(value)
		t.Cleanup(func() { change(original) })
	}
	t.Cleanup(func() { f.lab.beforeMedia = nil })
	f.check(t, path, token, 200, false)
	require.Nil(t, f.lab.beforeMedia, "expected a change before signing")
	f.check(t, path, token, nextStatus, false)
}

func TestDedicatedFamilyNoticeMedia(t *testing.T) {
	f := newNoticeMediaFixture(t)
	h, kg, uid := f.h, f.garden.kg, f.pc.UserID
	_, err := h.Auth.RecordConsent(f.parentCtx, uid, service.CurrentPrivacyPolicyVersion, "parent", "", "")
	require.NoError(t, err)
	t.Cleanup(func() {
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_consents WHERE actor_id=? AND kindergarten_id=?", uid, kg.ID).Error)
	})
	selected := seedSupportChild(t, h, kg, uid, "selected")
	recipient := f.pc.CurrentStudent
	require.NotEqual(t, recipient.ClassID, selected.ClassID)
	path := fmt.Sprintf("/api/v1/parent/notices/%d", f.notice.ID)
	token := f.parentLogin.Token
	f.check(t, path+studentQuery(recipient.ID), token, 200, true)
	f.check(t, path+studentQuery(selected.ID), token, 200, true)

	// The selected child stays enrolled. Only the sibling's class receives
	// this notice, even if the request names a different class.
	unrelated := &domain.Class{KindergartenID: kg.ID, Name: "无关班"}
	require.NoError(t, h.DB.Create(unrelated).Error)
	t.Cleanup(func() { h.HardDelete(t, unrelated, "id=?", unrelated.ID) })
	other := seedKindergartenWithChannel(t, h, "其他园", domain.AppChannelDedicated)
	var binding domain.StudentParent
	require.NoError(t, h.DB.Where("student_id=? AND user_id=?", recipient.ID, uid).First(&binding).Error)
	url := path + studentQuery(selected.ID) + fmt.Sprintf("&class_id=%d", unrelated.ID)
	f.check(t, url, token, 200, true)
	for _, tc := range []struct {
		name, table, field string
		id                 uint64
		value, original    any
		nextStatus         int
	}{
		{"unbound", "student_parents", "deleted_at", binding.ID, time.Now(), nil, 404},
		{"graduated", "students", "status", recipient.ID, 2, 1, 404},
		{"left", "students", "status", recipient.ID, 3, 1, 404},
		{"transferred", "students", "class_id", recipient.ID, selected.ClassID, recipient.ClassID, 404},
		{"inactive-class", "classes", "status", recipient.ClassID, 0, 1, 404},
		{"unrelated-class", "notice_targets", "class_id", f.target.ID, unrelated.ID, recipient.ClassID, 404},
		{"other-garden", "notices", "kindergarten_id", f.notice.ID, other.ID, kg.ID, 404},
		{"revoked", "notices", "status", f.notice.ID, domain.NoticeStatusRevoked, domain.NoticeStatusPublished, 200},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f.changeBeforeSigning(t, url, token, tc.table, tc.field, tc.id, tc.value, tc.original, tc.nextStatus)
		})
	}
}

func TestDedicatedTeacherNoticeMedia(t *testing.T) {
	f := newNoticeMediaFixture(t)
	h, g := f.h, f.garden
	oid := uniqueOpenID("notice-viewer")
	uid := seedMember(t, h, g.app("teacher"), oid, memberRole{"teacher", g.kg}).ID
	g.member(uid, "teacher", "13800000014")
	first := &domain.Class{KindergartenID: g.kg.ID, Name: "第一任教班"}
	require.NoError(t, h.DB.Create(first).Error)
	t.Cleanup(func() { h.HardDelete(t, first, "id=?", first.ID) })
	assign := func(classID uint64) uint64 {
		t.Helper()
		link := &domain.ClassTeacher{UserID: uid, ClassID: classID, Title: domain.TeacherTitleAssistant, Status: 1}
		require.NoError(t, h.DB.Create(link).Error)
		t.Cleanup(func() { h.HardDelete(t, link, "id=?", link.ID) })
		return link.ID
	}
	assign(first.ID)
	second := assign(f.tc.ClassID)
	_, err := h.Auth.RecordConsent(mediaContext(t, g, "teacher", oid), uid, service.CurrentPrivacyPolicyVersion, "teacher", "", "")
	require.NoError(t, err)
	_, err = h.Auth.RecordConsent(f.teacherCtx, f.tc.UserID, service.CurrentPrivacyPolicyVersion, "teacher", "", "")
	require.NoError(t, err)
	t.Cleanup(func() {
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_consents WHERE actor_id IN ? AND kindergarten_id=?", []uint64{uid, f.tc.UserID}, g.kg.ID).Error)
	})
	viewer, creator := g.login("teacher", oid).Token, f.teacherLogin.Token
	path := fmt.Sprintf("/api/v1/teacher/notices/%d", f.notice.ID)
	t.Run("second-assignment", func(t *testing.T) {
		f.check(t, path, viewer, 200, true)
	})
	t.Run("lost-assignment", func(t *testing.T) {
		f.changeBeforeSigning(t, path, viewer, "class_teachers", "status", second, 0, 1, 404)
	})
	t.Run("returned-to-draft", func(t *testing.T) {
		f.changeBeforeSigning(t, path, viewer, "notices", "status", f.notice.ID, domain.NoticeStatusDraft, domain.NoticeStatusPublished, 404)
	})
	t.Run("creator-lost-target", func(t *testing.T) {
		f.check(t, path, creator, 200, true)
		f.changeBeforeSigning(t, path, creator, "notice_targets", "class_id", f.target.ID, first.ID, f.tc.ClassID, 404)
	})
	t.Run("private-draft", func(t *testing.T) {
		require.NoError(t, h.DB.Model(f.notice).Update("status", domain.NoticeStatusDraft).Error)
		f.check(t, path, viewer, 404, false)
		require.NoError(t, h.DB.Delete(f.target).Error)
		f.check(t, path, creator, 200, true)
	})
}
