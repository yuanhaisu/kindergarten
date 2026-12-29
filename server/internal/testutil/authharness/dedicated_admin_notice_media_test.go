package authharness_test

import (
	"context"
	"net/url"
	"strconv"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	handler "kindergarten-server/internal/handler/http"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
)

func adminNoticeRoutes(t *testing.T, f *scheduledClass) {
	t.Helper()
	h := f.h
	settings := &domain.KindergartenAppSetting{KindergartenID: f.kg.ID, ExtraConfig: `{"notice":{"need_audit":false}}`}
	require.NoError(t, h.DB.Create(settings).Error)
	t.Cleanup(func() {
		h.HardDelete(t, settings, "id=?", settings.ID)
		h.HardDelete(t, &domain.NoticeAttachment{}, "notice_id IN (SELECT id FROM notices WHERE kindergarten_id=?)", f.kg.ID)
		h.HardDelete(t, &domain.Notice{}, "kindergarten_id=?", f.kg.ID)
	})
	notices := service.NewNoticeService(f.repo, repository.NewOperationLogRepo(h.DB))
	api := handler.NewHandler(
		h.Auth, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil,
		nil, nil, nil, nil, nil, nil, nil, notices, nil, nil, nil, nil,
		nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, nil,
		nil, nil, nil, nil, nil, nil, nil, nil, nil, h.Pairs,
	)
	admin := h.Authenticated.Group("/admin", middleware.RequirePermission(service.NewAdminAuthzService(
		repository.NewAdminRepo(h.DB), repository.NewUserRoleRepo(h.DB),
	)))
	admin.POST("/notices", api.CreateNotice)
	admin.GET("/notices/:id", api.GetNotice)
	admin.PUT("/notices/:id", api.UpdateNotice)
}

type adminNoticeDetail struct {
	ID          uint64
	Title       string
	Status      domain.NoticeStatus
	Attachments []service.NoticeAttachmentInput
}

func (d adminNoticeDetail) checkFiles(t *testing.T, keys ...string) {
	t.Helper()
	require.Len(t, d.Attachments, len(keys))
	for i, key := range keys {
		preview, err := url.Parse(d.Attachments[i].FileURL)
		require.NoError(t, err)
		require.Equal(t, "/"+key, preview.Path)
		require.NotEmpty(t, preview.Query().Get("Signature"))
	}
}

func TestDedicatedMediaAdminCreateNoticeRejectsWrongPurpose(t *testing.T) {
	f := newScheduledClass(t)
	editor := mediaEditor(t, f.dmpGarden, "notice:view", "notice:manage")
	adminNoticeRoutes(t, f)

	// Both uploads belong to this administrator. One invalid attachment
	// must roll back the whole notice, including the valid first attachment.
	file := adminUpload(t, f.dmpGarden, editor, "notice")
	avatar := adminUpload(t, f.dmpGarden, editor, "avatar")
	denied := f.h.PostJSONWithToken(t, "/api/v1/admin/notices", editor, gin.H{
		"title": "合成通知", "category": "other", "class_ids": []uint64{f.tc.ClassID},
		"attachments": []*service.UploadResult{file, avatar},
	})
	assertRowCount(t, f.h, &domain.Notice{}, 0, "kindergarten_id=?", f.kg.ID)
	assertRowCount(t, f.h, &domain.NoticeTarget{}, 0, "kindergarten_id=?", f.kg.ID)
	assertRowCount(t, f.h, &domain.NoticeAttachment{}, 0, "file_url IN ?", []string{file.FileURL, avatar.FileURL})
	assertRowCount(t, f.h, &domain.Message{}, 0, "kindergarten_id=? AND type=?", f.kg.ID, domain.MessageTypeNotice)
	assertRowCount(t, f.h, &domain.OperationLog{}, 0, "kindergarten_id=? AND module=? AND action=?", f.kg.ID, "notices", "create")
	expectBusiness(t, denied, 403, nil)
	require.Equal(t, 40300, denied.EnvelopeCode(t))
}

func TestDedicatedMediaAdminRetainsNoticeFiles(t *testing.T) {
	f := newScheduledClass(t)
	a := mediaEditor(t, f.dmpGarden, "notice:view", "notice:manage")
	b := mediaEditor(t, f.dmpGarden, "notice:view", "notice:manage")
	adminNoticeRoutes(t, f)

	const path = "/api/v1/admin/notices"
	create := func(t *testing.T, files ...*service.UploadResult) string {
		t.Helper()
		res := f.h.PostJSONWithToken(t, path, a, gin.H{
			"title": "Initial", "category": "other", "class_ids": []uint64{f.tc.ClassID},
			"scheduled_at": time.Now().Add(time.Hour).Format(time.RFC3339),
			"attachments":  files,
		})
		var created adminNoticeDetail
		expectBusiness(t, res, 201, &created)
		require.Equal(t, domain.NoticeStatusScheduled, created.Status)
		return path + "/" + strconv.FormatUint(created.ID, 10)
	}
	read := func(t *testing.T, detail string) adminNoticeDetail {
		t.Helper()
		var got adminNoticeDetail
		expectBusiness(t, f.h.Get(t, detail, b), 200, &got)
		return got
	}
	reject := func(t *testing.T, detail string, files any) {
		t.Helper()
		denied := f.h.PutJSONWithToken(t, detail, b, gin.H{
			"title": "Rejected", "attachments": files,
			"scheduled_at": time.Now().Add(3 * time.Hour).Format(time.RFC3339),
		})
		expectBusiness(t, denied, 403, nil)
		require.Equal(t, 40300, denied.EnvelopeCode(t))
	}

	file := adminUpload(t, f.dmpGarden, a, "notice")
	second := adminUpload(t, f.dmpGarden, a, "notice")
	detail := create(t, file, second)
	original := read(t, detail)
	original.checkFiles(t, file.FileURL, second.FileURL)
	first := original.Attachments[0]
	t.Run("another notice keeps its original dispatch on rejection", func(t *testing.T) {
		other := adminUpload(t, f.dmpGarden, a, "notice")
		target := create(t, other)
		reject(t, target, original.Attachments)
		before := read(t, target)
		require.Equal(t, "Initial", before.Title)
		require.Equal(t, domain.NoticeStatusScheduled, before.Status)
		before.checkFiles(t, other.FileURL)
		// Trigger the due job between the original and rejected delivery times.
		_, err := f.repo.PublishScheduledNotice(context.Background(), before.ID, time.Now().Add(2*time.Hour))
		require.NoError(t, err)
		require.Equal(t, domain.NoticeStatusPublished, read(t, target).Status)
	})
	edited := f.h.PutJSONWithToken(t, detail, b, gin.H{"title": "Edited", "attachments": original.Attachments})
	expectBusiness(t, edited, 200, nil)
	current := read(t, detail)
	require.Equal(t, "Edited", current.Title)
	require.Equal(t, domain.NoticeStatusScheduled, current.Status)
	current.checkFiles(t, file.FileURL, second.FileURL)

	t.Run("view permission alone", func(t *testing.T) {
		viewer := mediaEditor(t, f.dmpGarden, "notice:view")
		expectBusiness(t, f.h.PutJSONWithToken(t, detail, viewer, gin.H{"attachments": original.Attachments}), 403, nil)
	})
	t.Run("duplicate", func(t *testing.T) {
		reject(t, detail, []service.NoticeAttachmentInput{first, first})
	})
	t.Run("each existing occurrence can be retained once", func(t *testing.T) {
		target := create(t, file, file)
		prior := read(t, target)
		prior.checkFiles(t, file.FileURL, file.FileURL)
		expectBusiness(t, f.h.PutJSONWithToken(t, target, b, gin.H{"attachments": prior.Attachments}), 200, nil)
		reject(t, target, append(prior.Attachments, first))
		read(t, target).checkFiles(t, file.FileURL, file.FileURL)
	})
	t.Run("unlinked upload by the creator", func(t *testing.T) {
		reject(t, detail, []*service.UploadResult{adminUpload(t, f.dmpGarden, a, "notice")})
	})
	t.Run("wrong purpose even for own file", func(t *testing.T) {
		reject(t, detail, []*service.UploadResult{adminUpload(t, f.dmpGarden, b, "avatar")})
	})
	t.Run("same path on another host", func(t *testing.T) {
		reject(t, detail, []gin.H{{"file_url": "https://invalid.example/" + file.FileURL}})
	})
	other := seedKindergartenWithChannel(t, f.h, "other", domain.AppChannelDedicated)
	for _, tc := range []struct {
		name, field string
		bad, good   any
	}{
		{"other garden", "kindergarten_id", other.ID, f.kg.ID},
		{"unknown source", "source_role", nil, auth.ClientScopeAdminWeb},
		{"wrong purpose", "biz_type", "avatar", "notice"},
		{"removed upload", "deleted_at", time.Now(), nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			set := func(v any) {
				res := f.h.DB.Unscoped().Model(&domain.File{}).Where("id=?", file.ID).UpdateColumn(tc.field, v)
				require.NoError(t, res.Error)
				require.EqualValues(t, 1, res.RowsAffected)
			}
			set(tc.bad)
			t.Cleanup(func() { set(tc.good) })
			reject(t, detail, original.Attachments)
		})
	}
	unchanged := read(t, detail)
	require.Equal(t, "Edited", unchanged.Title)
	unchanged.checkFiles(t, file.FileURL, second.FileURL)
	t.Run("reorder then keep one and add another", func(t *testing.T) {
		replace := func(files []service.NoticeAttachmentInput) {
			t.Helper()
			res := f.h.PutJSONWithToken(t, detail, b, gin.H{"attachments": files})
			expectBusiness(t, res, 200, nil)
		}
		replace([]service.NoticeAttachmentInput{original.Attachments[1], first})
		read(t, detail).checkFiles(t, second.FileURL, file.FileURL)
		next := adminUpload(t, f.dmpGarden, b, "notice")
		replace([]service.NoticeAttachmentInput{first, {FileURL: next.FileURL}})
		read(t, detail).checkFiles(t, file.FileURL, next.FileURL)
		reject(t, detail, original.Attachments)
		read(t, detail).checkFiles(t, file.FileURL, next.FileURL)
		replace([]service.NoticeAttachmentInput{})
		reject(t, detail, []service.NoticeAttachmentInput{first})
		read(t, detail).checkFiles(t)
	})
}

func TestDedicatedMediaAdminNoticeTeacherFiles(t *testing.T) {
	source := newNoticeMediaFixture(t)
	f := source.garden.scheduledClass(source.teacherLogin, *source.pc.CurrentStudent, source.pc.UserID)
	editor := mediaEditor(t, f.dmpGarden, "notice:view", "notice:manage")
	adminNoticeRoutes(t, f)

	path := "/api/v1/admin/notices/" + strconv.FormatUint(source.notice.ID, 10)
	var seen adminNoticeDetail
	expectBusiness(t, f.h.Get(t, path, editor), 200, &seen)
	seen.checkFiles(t, source.file.FileURL)
	expectBusiness(t, f.h.PutJSONWithToken(t, path, editor, gin.H{"attachments": seen.Attachments}), 403, nil)
	expectBusiness(t, f.h.PutJSONWithToken(t, path, editor, gin.H{"title": "Text only"}), 200, nil)
	var after adminNoticeDetail
	expectBusiness(t, f.h.Get(t, path, editor), 200, &after)
	require.Equal(t, "Text only", after.Title)
	after.checkFiles(t, source.file.FileURL)
}
