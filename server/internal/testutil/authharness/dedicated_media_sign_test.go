package authharness_test

import (
	"context"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/ai/face"
	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/config"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
	"kindergarten-server/pkg/response"
)

type privateMediaFixture struct {
	h                         *authharness.Harness
	garden                    *dmpGarden
	teacher                   *service.TeacherPortalService
	parent                    *service.ParentPortalService
	teacherLogin, parentLogin *service.LoginResult
	teacherCtx, parentCtx     context.Context
	tc                        *service.TeacherPortalContext
	pc                        *service.ParentPortalContext
	files                     *service.FileService
}

func newPrivateMediaFixture(t *testing.T) *privateMediaFixture {
	t.Helper()
	return privateMediaInGarden(t, newDMPLab(t, authharness.New(t)).open())
}

func privateMediaInGarden(t *testing.T, g *dmpGarden) *privateMediaFixture {
	t.Helper()
	h := g.h
	toid, poid := uniqueOpenID("media-staff"), uniqueOpenID("media-family")
	tid := seedMember(t, h, g.app("teacher"), toid, memberRole{"teacher", g.kg}).ID
	pid := seedMember(t, h, g.app("parent"), poid, memberRole{"parent", g.kg}).ID
	g.member(tid, "teacher", "13800000012")
	g.member(pid, "parent", "13800000013")
	var student domain.Student
	require.NoError(t, h.DB.Where("kindergarten_id=?", g.kg.ID).First(&student).Error)
	link := &domain.ClassTeacher{UserID: tid, ClassID: student.ClassID, Title: domain.TeacherTitleHead, Status: 1}
	require.NoError(t, h.DB.Create(link).Error)
	t.Cleanup(func() {
		h.HardDelete(t, link, "id=?", link.ID)
		h.HardDelete(t, &domain.File{}, "user_id IN ?", []uint64{pid, tid})
	})
	tc, pc := mediaContext(t, g, "teacher", toid), mediaContext(t, g, "parent", poid)
	d := h.DB
	parent := service.NewParentPortalService(d, repository.NewParentRepo(d), repository.NewUserRoleRepo(d), repository.NewStudentRepo(d), repository.NewClassRepo(d), repository.NewPickupRepo(d), repository.NewCalendarRepo(d), repository.NewScopedNoticeRepo(d, g.pairs))
	parent.SetModuleAuthorizer(mediaModules{})
	teacher := service.NewTeacherPortalService(d, nil, nil, nil, repository.NewScopedNoticeRepo(d, g.pairs), nil, config.FaceConfig{})
	staff, err := teacher.ResolveContext(tc, tid, g.kg.ID)
	require.NoError(t, err)
	family, err := parent.ResolveMediaContext(pc, pid, g.kg.ID, &student.ID)
	require.NoError(t, err)
	return &privateMediaFixture{h, g, teacher, parent, g.login("teacher", toid), g.login("parent", poid), tc, pc, staff, family, service.NewFileService(repository.NewFileRepo(d), &mediaStore{}, mediaModules{})}
}

func (f *privateMediaFixture) upload(t *testing.T, role, biz string) *service.UploadResult {
	t.Helper()
	ctx, uid := f.teacherCtx, f.tc.UserID
	if role == "parent" {
		ctx, uid = f.parentCtx, f.pc.UserID
	}
	item, err := f.files.Upload(ctx, uid, f.garden.kg.ID, mediaFile(t), biz)
	require.NoError(t, err)
	return item
}

func (f *privateMediaFixture) route(path string, handler gin.HandlerFunc) {
	h := f.h
	h.Engine.GET("/api/v1/"+path, middleware.AuthJWT(h.Secret, h.Auth.TokenRevoker(), h.Auth.TenantEpochStore()), h.Handler.RequireDedicatedSession, h.Handler.ScopePrivateMedia, handler)
}

func (f *privateMediaFixture) family(t *testing.T, c *gin.Context) *service.ParentPortalContext {
	t.Helper()
	pc, err := f.parent.ResolveMediaContext(c.Request.Context(), middleware.GetUserID(c), middleware.GetKindergartenID(c), &f.pc.CurrentStudent.ID)
	require.NoError(t, err)
	return pc
}

// The harness signs locally with the OSS SDK. Expires bounds the issued
// URL's lifetime, but only an object-store check can prove remote rejection.
func growthPhotoExpiry(t *testing.T, raw, key, process string, start, end time.Time) time.Time {
	t.Helper()
	u, err := url.Parse(raw)
	require.True(t, err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Host == "test-bucket.oss-cn-hangzhou.aliyuncs.com",
		"expected a signed URL for the test bucket")
	require.True(t, u.Path == "/"+key, "wrong photo in signed URL")
	q, err := url.ParseQuery(u.RawQuery)
	require.True(t, err == nil && len(q["Signature"]) == 1 && q.Get("Signature") != "", "missing or ambiguous signature")
	require.Equal(t, process, q.Get("x-oss-process"))
	require.Len(t, q["Expires"], 1)
	expires, err := strconv.ParseInt(q.Get("Expires"), 10, 64)
	require.NoError(t, err)
	require.GreaterOrEqual(t, expires, start.Add(service.PrivateMediaTTL).Unix())
	require.LessOrEqual(t, expires, end.Add(service.PrivateMediaTTL).Unix())
	require.LessOrEqual(t, expires, end.Add(time.Hour).Unix(), "private photo lifetime exceeds one hour")
	return time.Unix(expires, 0)
}

// TC-DMP-0017: exercise signing and revocation through ParentGrowthDetail.
func TestDedicatedMediaSigningRechecksGrowthAndLiveChild(t *testing.T) {
	lab := newBusinessLab(t)
	f := privateMediaInGarden(t, lab.open())
	h := f.h
	consent := func() {
		t.Helper()
		_, err := h.Auth.RecordConsent(f.parentCtx, f.pc.UserID, service.CurrentPrivacyPolicyVersion, "parent", "", "")
		require.NoError(t, err)
	}
	withdraw := func() {
		t.Helper()
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_consents WHERE actor_id=? AND kindergarten_id=?", f.pc.UserID, f.garden.kg.ID).Error)
	}
	consent()
	t.Cleanup(withdraw)
	child := f.pc.CurrentStudent
	sibling := seedSupportChild(t, h, f.garden.kg, f.pc.UserID, "另一位孩子")
	require.NoError(t, h.DB.Model(sibling).Update("class_id", child.ClassID).Error)
	pic := f.upload(t, "teacher", "growth")
	entry, err := f.teacher.CreateGrowthLog(f.teacherCtx, f.tc, service.TeacherGrowthInput{
		Content: "合成照片", TargetType: 2, StudentIDs: []uint64{child.ID, sibling.ID},
		Media: []service.MediaInput{{FileID: pic.ID, StudentIDs: []uint64{child.ID}}},
	})
	require.NoError(t, err)
	logID := entry["id"].(uint64)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.GrowthMediaStudent{}, "media_id IN (SELECT id FROM growth_media WHERE log_id=?)", logID)
		h.HardDelete(t, &domain.GrowthMedia{}, "log_id=?", logID)
		h.HardDelete(t, &domain.GrowthLogStudent{}, "log_id=?", logID)
		h.HardDelete(t, &domain.GrowthDailyLog{}, "id=?", logID)
	})
	var media domain.GrowthMedia
	require.NoError(t, h.DB.Where("log_id=?", logID).First(&media).Error)
	path := "/api/v1/parent/growth/feed/" + strconv.FormatUint(logID, 10)
	type detail struct {
		Content string
		Media   []service.UploadResult
	}
	read := func(id uint64, status int) (detail, string) {
		t.Helper()
		result := h.Get(t, path+studentQuery(id), f.parentLogin.Token)
		var got detail
		expectBusiness(t, result, status, &got)
		if status == 200 {
			require.Equal(t, "合成照片", got.Content)
		}
		// Normalize the SDK's escaped path separators before looking for
		// unprotected references elsewhere in the response.
		return got, strings.NewReplacer("%2F", "/", "%2f", "/").Replace(string(result.Body))
	}
	signedPhoto := func() (time.Time, time.Time) {
		t.Helper()
		start := time.Now()
		got, body := read(child.ID, 200)
		end := time.Now()
		require.Equal(t, 1, len(got.Media))
		require.Equal(t, 2, strings.Count(body, "private/"), "only the two signed URLs may contain the key")
		original := growthPhotoExpiry(t, got.Media[0].FileURL, pic.FileURL, "", start, end)
		thumb := growthPhotoExpiry(t, got.Media[0].ThumbURL, pic.FileURL, "image/resize,w_200", start, end)
		return original, thumb
	}
	noPhoto := func(id uint64, status int) int {
		t.Helper()
		got, body := read(id, status)
		require.False(t, strings.Contains(body, "media.invalid/"), "raw historical address escaped redaction")
		require.False(t, strings.Contains(body, "private/") || strings.Contains(strings.ToLower(body), "signature="),
			"private reference or signature escaped redaction")
		for _, item := range got.Media {
			require.True(t, item.FileURL == "" && item.ThumbURL == "", "unexpected original or thumbnail address")
		}
		return len(got.Media)
	}

	// Both children receive the text. Only the depicted child may see the photograph.
	require.Zero(t, noPhoto(sibling.ID, 200))
	signedPhoto()
	lab.beforeMedia = func() {
		require.NoError(t, h.DB.Model(&domain.GrowthMediaStudent{}).Where("media_id=?", media.ID).Update("manual_confirmed", false).Error)
	}
	noPhoto(child.ID, 200)
	lab.beforeMedia = nil
	require.Zero(t, noPhoto(child.ID, 200))
	require.NoError(t, h.DB.Model(&domain.GrowthMediaStudent{}).Where("media_id=?", media.ID).Update("manual_confirmed", true).Error)

	// Historical absolute references outside the test bucket must never
	// pass through unchanged, even for a confirmed child.
	refs := func(original, thumb string) {
		t.Helper()
		require.NoError(t, h.DB.Model(&media).Updates(map[string]any{"file_url": original, "thumb_url": thumb}).Error)
	}
	refs("https://media.invalid/old.jpg", "https://media.invalid/old-thumb.jpg")
	noPhoto(child.ID, 200)
	refs(pic.FileURL, pic.ThumbURL)

	lab.beforeMedia = withdraw
	noPhoto(child.ID, 403)
	lab.beforeMedia = nil
	noPhoto(child.ID, 403)
	consent()

	original, thumb := signedPhoto()
	var unbound time.Time
	lab.beforeMedia = func() {
		require.NoError(t, h.DB.Where("user_id=? AND student_id=?", f.pc.UserID, child.ID).Delete(&domain.StudentParent{}).Error)
		unbound = time.Now()
	}
	noPhoto(child.ID, 403)
	require.False(t, unbound.IsZero(), "expected unbinding during media resolution")
	lab.beforeMedia = nil
	noPhoto(child.ID, 403)
	require.Zero(t, noPhoto(sibling.ID, 200))

	// Report only the remaining window, never the URLs, keys or signatures.
	remaining := max(original.Sub(unbound), thumb.Sub(unbound))
	require.Positive(t, remaining)
	require.LessOrEqual(t, remaining, time.Hour)
	t.Logf("SDK expiry after unbinding: original=%s thumbnail=%s longest=%s",
		original.Sub(unbound), thumb.Sub(unbound), remaining)
}

func TestDedicatedMediaSigningRechecksAlbumStatusAndAssignment(t *testing.T) {
	f := newPrivateMediaFixture(t)
	h := f.h
	pic := f.upload(t, "teacher", "album")
	album, err := f.teacher.CreateAlbum(f.teacherCtx, f.tc, service.TeacherAlbumInput{Title: "测试相册", Category: "daily", AlbumDate: "2026-12-02", Photos: []service.TeacherAlbumPhotoInput{{FileID: pic.ID, StudentIDs: []uint64{f.pc.CurrentStudent.ID}, SubjectsConfirmed: true}}})
	require.NoError(t, err)
	id := album["id"].(uint64)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.AlbumPhotoStudent{}, "photo_id IN (SELECT id FROM album_photos WHERE album_id=?)", id)
		h.HardDelete(t, &domain.AlbumStudent{}, "album_id=?", id)
		h.HardDelete(t, &domain.AlbumPhoto{}, "album_id=?", id)
		h.HardDelete(t, &domain.Album{}, "id=?", id)
	})
	set := func(status string) {
		require.NoError(t, h.DB.Model(&domain.Album{}).Where("id=?", id).Update("status", status).Error)
	}
	require.NoError(t, h.DB.Model(&domain.File{}).Where("id=?", pic.ID).Update("kindergarten_id", f.garden.kg.ID+1).Error)
	_, err = f.teacher.PublishAlbum(f.teacherCtx, f.tc, id)
	require.Error(t, err)
	require.NoError(t, h.DB.Model(&domain.File{}).Where("id=?", pic.ID).Update("kindergarten_id", f.garden.kg.ID).Error)
	set(domain.AlbumStatusPublished)
	var afterRead func()
	f.route("parent/class-albums", func(c *gin.Context) {
		pc := f.family(t, c)
		data, err := f.parent.ListClassAlbums(c.Request.Context(), pc, 1, 20)
		require.NoError(t, err)
		if afterRead != nil {
			afterRead()
		}
		response.OK(c, data)
	})
	read := func(status int) string {
		result := h.Get(t, "/api/v1/parent/class-albums", f.parentLogin.Token)
		require.Equal(t, status, result.Status, string(result.Body))
		return strings.ReplaceAll(string(result.Body), "%2F", "/")
	}
	require.Contains(t, read(200), "Signature=")
	afterRead = func() { set(domain.AlbumStatusUnpublished) }
	require.NotContains(t, read(200), pic.FileURL)
	set(domain.AlbumStatusPublished)
	old := f.garden.keys[f.garden.app("parent")]
	afterRead = func() { delete(f.garden.keys, f.garden.app("parent")) }
	require.NotContains(t, read(503), pic.FileURL)
	f.garden.keys[f.garden.app("parent")] = old
	afterRead = func() { f.garden.act("suspend", "parent", ""); f.garden.act("resume", "parent", "") }
	require.NotContains(t, read(401), pic.FileURL)
	afterRead = nil
	require.NotContains(t, read(401), pic.FileURL)
}

func TestDedicatedMediaCheckinAndHealthRequireMatchingBusiness(t *testing.T) {
	f := newPrivateMediaFixture(t)
	h := f.h
	kg, student := f.garden.kg.ID, f.pc.CurrentStudent
	parentFile := f.upload(t, "parent", "task")
	wrong := f.upload(t, "parent", "leave")
	staffFile := f.upload(t, "teacher", "task")
	healthFile := f.upload(t, "teacher", "health")
	now := time.Now()
	task := &domain.ParentTask{KindergartenID: kg, ClassID: student.ClassID, CreatorID: f.tc.UserID, Title: "合成任务", Frequency: domain.TaskFrequencyDaily, StartDate: now.AddDate(0, 0, -1), EndDate: now.AddDate(0, 0, 1), Status: 1, RecognitionRitual: domain.TaskRitualSticker, StarScope: domain.TaskStarScopeTask}
	require.NoError(t, h.DB.Create(task).Error)
	t.Cleanup(func() {
		// The append-only trigger permits history cleanup only after soft delete.
		require.NoError(t, h.DB.Delete(task).Error)
		h.HardDelete(t, &domain.TaskCheckInRevision{}, "task_id=?", task.ID)
		h.HardDelete(t, &domain.TaskCheckIn{}, "task_id=?", task.ID)
		h.HardDelete(t, &domain.TaskResponse{}, "task_id=?", task.ID)
		h.HardDelete(t, &domain.TaskCheckInState{}, "task_id=?", task.ID)
		h.HardDelete(t, &domain.TaskReadMark{}, "task_id=?", task.ID)
		h.HardDelete(t, task, "id=?", task.ID)
	})
	for _, file := range []*service.UploadResult{wrong, staffFile} {
		_, err := f.parent.CheckinTask(f.parentCtx, f.pc, task.ID, "", file.ID)
		require.Error(t, err)
	}
	// The same user_id is insufficient even when biz_type and file_id match.
	move := func(kgID uint64) {
		require.NoError(t, h.DB.Model(&domain.File{}).Where("id=?", parentFile.ID).Update("kindergarten_id", kgID).Error)
	}
	move(kg + 1)
	_, err := f.parent.CheckinTask(f.parentCtx, f.pc, task.ID, "", parentFile.ID)
	require.Error(t, err)
	move(kg)
	result, err := f.parent.CheckinTask(f.parentCtx, f.pc, task.ID, "", parentFile.ID)
	require.NoError(t, err)
	checkinID := result["id"].(uint64)
	move(kg + 1)
	_, err = f.parent.UpdateTaskCheckin(f.parentCtx, f.pc, checkinID, service.TaskCheckinWriteInput{Content: "保留", Version: 1})
	require.Error(t, err)
	move(kg)
	_, err = f.parent.UpdateTaskCheckin(f.parentCtx, f.pc, checkinID, service.TaskCheckinWriteInput{Content: "保留", Version: 1})
	require.NoError(t, err)
	_, err = f.teacher.RespondTask(f.teacherCtx, f.tc, task.ID, checkinID, domain.TaskRitualSticker, "flower", "", healthFile.ID)
	require.Error(t, err)
	var afterRead func()
	f.route("parent/tasks/:id", func(c *gin.Context) {
		pc := f.family(t, c)
		data, err := f.parent.GetTask(c.Request.Context(), pc, task.ID)
		require.NoError(t, err)
		if afterRead != nil {
			afterRead()
		}
		response.OK(c, data)
	})
	readTask := func() string {
		result := h.Get(t, "/api/v1/parent/tasks/"+strconv.FormatUint(task.ID, 10), f.parentLogin.Token)
		require.Equal(t, 200, result.Status, string(result.Body))
		return strings.ReplaceAll(string(result.Body), "%2F", "/")
	}
	require.Contains(t, readTask(), "Signature=")
	afterRead = func() { move(kg + 1) }
	require.NotContains(t, readTask(), parentFile.FileURL)
	move(kg)
	afterRead = func() { require.NoError(t, h.DB.Model(task).Update("target_student_id", student.ID+1).Error) }
	require.NotContains(t, readTask(), parentFile.FileURL)
	check := &domain.MorningHealthCheck{KindergartenID: kg, StudentID: student.ID, ClassID: student.ClassID, Date: "2026-01-01", PickupRecordID: student.ID}
	require.NoError(t, h.DB.Create(check).Error)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.HealthCheckMedia{}, "check_id=?", check.ID)
		h.HardDelete(t, check, "id=?", check.ID)
	})
	health := service.NewHealthCheckService(h.DB, repository.NewHealthCheckRepo(h.DB), nil, repository.NewFileRepo(h.DB), nil)
	add := func(file *service.UploadResult) error {
		_, err := health.AddMedia(f.teacherCtx, kg, check.ID, file.ID, f.tc.UserID, "skin", "")
		return err
	}
	require.Error(t, add(staffFile))
	require.NoError(t, add(healthFile))
	afterRead = nil
	f.route("doctor/health/:id", func(c *gin.Context) {
		data, err := health.GetDetail(c.Request.Context(), kg, check.ID)
		require.NoError(t, err)
		if afterRead != nil {
			afterRead()
		}
		response.OK(c, data)
	})
	readHealth := func(status int) string {
		result := h.Get(t, "/api/v1/doctor/health/"+strconv.FormatUint(check.ID, 10), f.teacherLogin.Token)
		require.Equal(t, status, result.Status, string(result.Body))
		return strings.ReplaceAll(string(result.Body), "%2F", "/")
	}
	require.Contains(t, readHealth(200), "Signature=")
	afterRead = func() {
		require.NoError(t, h.DB.Model(&domain.ClassTeacher{}).Where("user_id=?", f.tc.UserID).Update("status", 2).Error)
	}
	require.NotContains(t, readHealth(403), healthFile.FileURL)
	require.Error(t, add(healthFile))
}

func TestDedicatedMediaAttachmentsAndProfilesAreNotInterchangeable(t *testing.T) {
	f := newPrivateMediaFixture(t)
	h := f.h
	sid := f.pc.CurrentStudent.ID
	leave, avatar, pickup, notice := f.upload(t, "parent", "leave"), f.upload(t, "parent", "avatar"), f.upload(t, "parent", "pickup"), f.upload(t, "teacher", "notice")
	t.Cleanup(func() {
		h.HardDelete(t, &domain.LeaveAttachment{}, "leave_id IN (SELECT id FROM leave_requests WHERE applicant_id=?)", f.pc.UserID)
		h.HardDelete(t, &domain.LeaveRequest{}, "applicant_id=?", f.pc.UserID)
		h.HardDelete(t, &domain.PickupAuthorization{}, "student_id=?", sid)
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_notice_dispatches WHERE kindergarten_id=?", f.garden.kg.ID).Error)
		h.HardDelete(t, &domain.ContentAudit{}, "kindergarten_id=?", f.garden.kg.ID)
		h.HardDelete(t, &domain.NoticeAttachment{}, "notice_id IN (SELECT id FROM notices WHERE creator_id=?)", f.tc.UserID)
		h.HardDelete(t, &domain.NoticeTarget{}, "notice_id IN (SELECT id FROM notices WHERE creator_id=?)", f.tc.UserID)
		h.HardDelete(t, &domain.Notice{}, "creator_id=?", f.tc.UserID)
	})
	createLeave := func(ref string) (map[string]any, error) {
		return f.parent.CreateLeave(f.parentCtx, f.pc, service.ParentLeaveInput{StudentID: sid, Reason: "测试", StartDate: "2026-12-27", EndDate: "2026-12-27", Attachments: []service.ParentLeaveAttachmentInput{{FileType: "image", FileURL: ref}}})
	}
	createNotice := func(ref string) (map[string]any, error) {
		return f.teacher.CreateNotice(f.teacherCtx, f.tc, service.TeacherNoticeInput{Title: "测试", Content: "合成", ClassIDs: []uint64{f.tc.ClassID}, Attachments: []service.TeacherNoticeAttachmentInput{{FileURL: ref}}})
	}
	createPickup := func(ref string) error {
		_, err := f.parent.CreateAuthorizedPerson(f.parentCtx, f.pc, service.CreateAuthorizedPersonInput{Name: "合成", Phone: "13800000009", Relation: "mother", Avatar: ref})
		return err
	}
	setAvatar := func(ref string) error {
		_, err := f.parent.UpdateStudentProfile(f.parentCtx, f.pc, map[string]any{"avatar": ref})
		return err
	}
	_, err := createLeave(avatar.FileURL)
	require.Error(t, err)
	_, err = createNotice(leave.FileURL)
	require.Error(t, err)
	require.Error(t, createPickup(avatar.FileURL))
	require.Error(t, setAvatar(pickup.FileURL))
	require.NoError(t, createPickup(pickup.FileURL))
	require.NoError(t, setAvatar(avatar.FileURL+"?x-oss-signature="+strings.Repeat("x", 550)))
	lr, err := createLeave(leave.FileURL + "?Signature=old")
	require.NoError(t, err)
	n, err := createNotice(notice.FileURL + "?x-oss-signature=old")
	require.NoError(t, err)
	// Seed the post-review state to test attachment visibility independently.
	require.NoError(t, h.DB.Model(&domain.Notice{}).Where("id=?", n["id"]).Update("status", domain.NoticeStatusPublished).Error)
	var afterRead func()
	f.route("parent/notices/:id", func(c *gin.Context) {
		pc := f.family(t, c)
		data, err := f.parent.GetNotice(c.Request.Context(), pc, n["id"].(uint64))
		require.NoError(t, err)
		if afterRead != nil {
			afterRead()
		}
		response.OK(c, data)
	})
	f.route("parent/leaves/:id", func(c *gin.Context) {
		pc := f.family(t, c)
		data, err := f.parent.GetLeave(c.Request.Context(), pc, lr["id"].(uint64))
		require.NoError(t, err)
		if afterRead != nil {
			afterRead()
		}
		response.OK(c, data)
	})
	read := func(path string, id any) string {
		result := h.Get(t, "/api/v1/parent/"+path+"/"+strconv.FormatUint(id.(uint64), 10), f.parentLogin.Token)
		require.Equal(t, 200, result.Status, string(result.Body))
		return strings.ReplaceAll(string(result.Body), "%2F", "/")
	}
	data := read("notices", n["id"])
	require.Contains(t, data, notice.FileURL)
	require.Contains(t, data, "Signature=")
	require.NotContains(t, data, "signature=old")
	require.Contains(t, read("leaves", lr["id"]), leave.FileURL)
	afterRead = func() {
		require.NoError(t, h.DB.Model(&domain.Notice{}).Where("id=?", n["id"]).Update("status", domain.NoticeStatusRevoked).Error)
	}
	require.NotContains(t, read("notices", n["id"]), notice.FileURL)
	afterRead = func() { require.NoError(t, h.DB.Where("leave_id=?", lr["id"]).Delete(&domain.LeaveAttachment{}).Error) }
	require.NotContains(t, read("leaves", lr["id"]), leave.FileURL)
}

type enforcedMediaConsent struct{ *service.AuthService }

func (enforcedMediaConsent) ConsentEnforced() bool { return true }

func TestDedicatedMediaRechecksConsentAndAdminPermissionBeforeSigning(t *testing.T) {
	f := newPrivateMediaFixture(t)
	h := f.h
	sid := f.pc.CurrentStudent.ID
	avatar := f.upload(t, "parent", "avatar")
	_, err := f.parent.UpdateStudentProfile(f.parentCtx, f.pc, map[string]any{"avatar": avatar.FileURL})
	require.NoError(t, err)
	_, err = h.Auth.RecordConsent(f.parentCtx, f.pc.UserID, service.CurrentPrivacyPolicyVersion, "parent", "", "")
	require.NoError(t, err)
	clear := func() {
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_consents WHERE actor_id=? AND kindergarten_id=?", f.pc.UserID, f.garden.kg.ID).Error)
	}
	t.Cleanup(clear)
	phone := uniquePhone()
	admin := createAdminUser(t, h, phone, "Password@123", f.garden.kg)
	role := func(code string) {
		require.NoError(t, h.DB.Model(&domain.UserRole{}).Where("user_id=? AND role='admin' AND kindergarten_id=?", admin.ID, f.garden.kg.ID).Update("admin_role", code).Error)
	}
	role("super_admin")
	login := loginWithPassword(t, h, phone, "Password@123")
	require.Equal(t, 200, login.Status)
	var staff service.LoginResult
	login.DecodeData(t, &staff)
	access := service.NewAdminAuthzService(repository.NewAdminRepo(h.DB), repository.NewUserRoleRepo(h.DB))
	for _, test := range []struct {
		name, token string
		gate        gin.HandlerFunc
		revoke      func()
	}{
		{"parent", f.parentLogin.Token, middleware.RequireConsent(enforcedMediaConsent{h.Auth}), clear},
		{"admin", staff.Token, middleware.RequirePermission(access), func() { role("admin") }},
	} {
		t.Run(test.name, func(t *testing.T) {
			revoked := false
			path := "/api/v1/" + test.name + "/students/"
			h.Engine.GET(path+":id", middleware.AuthJWT(h.Secret, h.Auth.TokenRevoker(), h.Auth.TenantEpochStore()), h.Handler.RequireDedicatedSession, h.Handler.ScopePrivateMedia, test.gate, func(c *gin.Context) {
				if test.name == "parent" {
					f.family(t, c)
				}
				var child domain.Student
				require.NoError(t, h.DB.First(&child, sid).Error)
				if revoked {
					test.revoke()
				}
				response.OK(c, map[string]any{"id": child.ID, "avatar": child.Avatar})
			})
			first := h.Get(t, path+strconv.FormatUint(sid, 10), test.token)
			require.Equal(t, 200, first.Status, string(first.Body))
			require.Contains(t, string(first.Body), "Signature=")
			revoked = true
			second := h.Get(t, path+strconv.FormatUint(sid, 10), test.token)
			require.Equal(t, 403, second.Status)
			require.NotContains(t, string(second.Body), "Signature=")
			require.NotContains(t, string(second.Body), avatar.FileURL)
		})
	}
}

func TestDedicatedMediaAdminFacesRequireCurrentStudentAndSource(t *testing.T) {
	f := newPrivateMediaFixture(t)
	h := f.h
	phone := uniquePhone()
	admin := createAdminUser(t, h, phone, "Password@123", f.garden.kg)
	require.NoError(t, h.DB.Model(&domain.UserRole{}).Where("user_id=? AND role='admin' AND kindergarten_id=?", admin.ID, f.garden.kg.ID).Update("admin_role", "super_admin").Error)
	login := loginWithPassword(t, h, phone, "Password@123")
	require.Equal(t, 200, login.Status)
	var staff service.LoginResult
	login.DecodeData(t, &staff)
	sid, kg := f.pc.CurrentStudent.ID, f.garden.kg.ID
	file := domain.File{KindergartenID: kg, UserID: admin.ID, SourceRole: auth.ClientScopeAdminWeb, BizType: "face", FileType: "image", FileURL: "private/uploads/face/synthetic-" + strconv.FormatUint(sid, 10) + ".jpg"}
	require.NoError(t, h.DB.Create(&file).Error)
	row := domain.StudentFace{StudentID: sid, FaceURL: file.FileURL}
	t.Cleanup(func() {
		h.HardDelete(t, &domain.StudentFace{}, "student_id=?", sid)
		h.HardDelete(t, &domain.File{}, "id=?", file.ID)
	})
	require.NoError(t, h.DB.Create(&row).Error)
	// Exercise read-only metadata. No fetch or provider request is made.
	registry := service.NewFaceRegistryService(h.DB, face.NewMockProvider(), config.FaceConfig{})
	access := service.NewAdminAuthzService(repository.NewAdminRepo(h.DB), repository.NewUserRoleRepo(h.DB))
	var change func()
	h.Engine.GET("/api/v1/admin/students/:id/faces", middleware.AuthJWT(h.Secret, h.Auth.TokenRevoker(), h.Auth.TenantEpochStore()), h.Handler.RequireDedicatedSession, h.Handler.ScopePrivateMedia, middleware.RequirePermission(access), func(c *gin.Context) {
		data, err := registry.ListStudentFaces(c.Request.Context(), kg, sid)
		require.NoError(t, err)
		if change != nil {
			change()
		}
		response.OK(c, data)
	})
	read := func() string {
		res := h.Get(t, "/api/v1/admin/students/"+strconv.FormatUint(sid, 10)+"/faces", staff.Token)
		require.Equal(t, 200, res.Status, string(res.Body))
		return strings.ReplaceAll(string(res.Body), "%2F", "/")
	}
	require.Contains(t, read(), "Signature=")
	change = func() {
		require.NoError(t, h.DB.Model(&domain.File{}).Where("id=?", file.ID).Update("kindergarten_id", kg+1).Error)
	}
	require.NotContains(t, read(), file.FileURL)
	require.NoError(t, h.DB.Model(&domain.File{}).Where("id=?", file.ID).Update("kindergarten_id", kg).Error)
	change = func() { require.NoError(t, h.DB.Where("id=?", row.ID).Delete(&domain.StudentFace{}).Error) }
	require.NotContains(t, read(), file.FileURL)
}
