package authharness_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/config"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

type retainedFamily struct {
	*dmpGarden
	oid                   string
	contact               *domain.DedicatedContact
	child                 domain.Student
	visibleKey, hiddenKey string
}

type retainedConsent struct{ *service.AuthService }

func (retainedConsent) ConsentEnforced() bool { return true }

type retainedModule struct{ kg uint64 }

func (a retainedModule) Decide(_ context.Context, kg uint64, module string, write bool) (service.ModuleDecision, error) {
	return service.ModuleDecision{Allowed: a.kg == kg && module == "album" && !write}, nil
}

func newRetainedFamily(t *testing.T) *retainedFamily {
	t.Helper()
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	oid := uniqueOpenID("graduate")
	u := seedMember(t, h, g.app("parent"), oid, memberRole{"parent", g.kg})
	f := &retainedFamily{dmpGarden: g, oid: oid, contact: g.member(u.ID, "parent", "13800000001")}
	require.NoError(t, h.DB.Where("kindergarten_id=?", g.kg.ID).First(&f.child).Error)
	routes := h.Authenticated.Group("/parent", middleware.RequireConsent(retainedConsent{h.Auth}))
	routes.GET("/students", h.Handler.ParentListStudents)
	routes.GET("/student/profile", h.Handler.ParentStudentProfile)
	routes.PUT("/student/profile", h.Handler.ParentUpdateStudentProfile)
	routes.GET("/class-albums", h.Handler.ParentListClassAlbums)
	routes.GET("/class-albums/:id", h.Handler.ParentGetClassAlbum)
	routes.GET("/growth/album", h.Handler.ParentGrowthAlbum)
	routes.GET("/leaves", h.Handler.ParentListLeaves)
	routes.POST("/leaves", h.Handler.ParentCreateLeave)
	routes.POST("/students/bind", h.Handler.ParentBindStudent)
	h.ParentPortal.SetModuleAuthorizer(retainedModule{g.kg.ID})
	t.Cleanup(func() {
		h.HardDelete(t, &domain.UserConsent{}, "user_id=?", u.ID)
		h.HardDelete(t, &domain.OperationLog{}, "kindergarten_id=? AND module='students'", g.kg.ID)
	})
	return f
}

func (f *retainedFamily) graduate(t *testing.T) {
	t.Helper()
	db := f.h.DB
	svc := service.NewStudentService(db, repository.NewStudentRepo(db), repository.NewClassRepo(db),
		repository.NewUserRepo(db), repository.NewUserRoleRepo(db), repository.NewKindergartenRepo(db), repository.NewOperationLogRepo(db))
	_, err := svc.UpdateStudentStatus(context.Background(), f.kg.ID, 1, f.child.ID, service.UpdateStudentStatusReq{Status: 2}, "", "")
	require.NoError(t, err)
}

const retainedAlbums = "/api/v1/parent/class-albums"
const retainedChildren = "/api/v1/parent/students"

func (f *retainedFamily) seedAlbum(t *testing.T) string {
	t.Helper()
	// Exercise the same upload provenance and signing checks as an active family.
	g, h := f.dmpGarden, f.h
	oid := uniqueOpenID("retained-teacher")
	uid := seedMember(t, h, g.app("teacher"), oid, memberRole{"teacher", g.kg}).ID
	g.member(uid, "teacher", "13800000012")
	link := &domain.ClassTeacher{UserID: uid, ClassID: f.child.ClassID, Title: domain.TeacherTitleHead, Status: 1}
	require.NoError(t, h.DB.Create(link).Error)
	t.Cleanup(func() {
		h.HardDelete(t, link, "id=?", link.ID)
		h.HardDelete(t, &domain.File{}, "user_id=?", uid)
	})
	ctx := mediaContext(t, g, "teacher", oid)
	teacher := service.NewTeacherPortalService(h.DB, nil, nil, nil, repository.NewScopedNoticeRepo(h.DB, g.pairs), nil, config.FaceConfig{})
	tc, err := teacher.ResolveContext(ctx, uid, g.kg.ID)
	require.NoError(t, err)
	files := service.NewFileService(repository.NewFileRepo(h.DB), &mediaStore{}, mediaModules{})
	upload := func() *service.UploadResult {
		photo, err := files.Upload(ctx, uid, g.kg.ID, mediaFile(t), "album")
		require.NoError(t, err)
		return photo
	}
	visible, unconfirmed := upload(), upload()
	f.visibleKey, f.hiddenKey = visible.FileURL, unconfirmed.FileURL
	require.NotEmpty(t, f.hiddenKey)
	require.NotEqual(t, f.visibleKey, f.hiddenKey)
	album, err := teacher.CreateAlbum(ctx, tc, service.TeacherAlbumInput{
		Title: "合成毕业相册", Category: "daily", AlbumDate: time.Now().Format("2006-01-02"),
		Photos: []service.TeacherAlbumPhotoInput{
			{FileID: visible.ID, StudentIDs: []uint64{f.child.ID}, SubjectsConfirmed: true},
			{FileID: unconfirmed.ID, StudentIDs: []uint64{f.child.ID}},
		},
	})
	require.NoError(t, err)
	id := album["id"].(uint64)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.AlbumPhotoStudent{}, "photo_id IN (SELECT id FROM album_photos WHERE album_id=?)", id)
		h.HardDelete(t, &domain.AlbumStudent{}, "album_id=?", id)
		h.HardDelete(t, &domain.AlbumPhoto{}, "album_id=?", id)
		h.HardDelete(t, &domain.Album{}, "id=?", id)
	})
	require.NoError(t, h.DB.Model(&domain.Album{}).Where("id=?", id).Update("status", domain.AlbumStatusPublished).Error)
	return retainedAlbums + "/" + strconv.FormatUint(id, 10)
}

func (f *retainedFamily) readAlbum(t *testing.T, token, detail string) {
	t.Helper()
	for _, route := range []string{retainedAlbums, detail} {
		res := f.h.Get(t, route+"?scope=all&student_id="+strconv.FormatUint(f.child.ID, 10), token)
		require.Equal(t, 200, res.Status)
		require.Contains(t, string(res.Body), `"visible_photo_count":1`)
		body := strings.ReplaceAll(string(res.Body), "%2F", "/")
		require.Contains(t, body, f.visibleKey)
		require.Contains(t, body, "Signature=")
		require.NotContains(t, body, f.hiddenKey)
	}
}

func (f *retainedFamily) consent(t *testing.T, out *service.LoginResult) {
	t.Helper()
	for _, path := range []string{retainedChildren, retainedAlbums} {
		denied := f.h.Get(t, path, out.Token)
		require.Equal(t, 403, denied.Status)
		require.Equal(t, middleware.ConsentRequiredCode, denied.EnvelopeCode(t))
	}
	require.Equal(t, 200, f.h.PostJSONWithToken(t, "/api/v1/common/consent", out.Token, map[string]string{"policy_version": out.CurrentPolicyVersion}).Status)
}

func TestDedicatedSessionRetainedOnlyChild(t *testing.T) {
	f := newRetainedFamily(t)
	detail := f.seedAlbum(t)
	f.graduate(t)
	// Freeze only this family's proof clock at the exact end of the 90-day window.
	var graduated domain.Student
	require.NoError(t, f.h.DB.First(&graduated, f.child.ID).Error)
	require.NotNil(t, graduated.StatusChangedAt)
	now := graduated.StatusChangedAt.Add(90 * 24 * time.Hour)
	db := f.h.DB.Session(&gorm.Session{NowFunc: func() time.Time { return now }})
	*f.pairs = *service.NewPairService(db).WithDelivery(f.keys, issuance.Catalog{Directory: f.directory, Environment: "staging"})
	r := f.login("parent", f.oid)
	f.consent(t, r)
	res := f.h.Get(t, retainedChildren, r.Token)
	require.Equal(t, 200, res.Status)
	var data struct{ List []map[string]any }
	res.DecodeData(t, &data)
	require.Equal(t, []map[string]any{{"id": float64(f.child.ID), "name": f.child.Name, "is_current": true, "album_read_only": true}}, data.List)
	f.readAlbum(t, r.Token, detail)
	require.Equal(t, 403, f.h.Get(t, "/api/v1/parent/leaves", r.Token).Status)
	require.Equal(t, 403, f.h.PostJSONWithToken(t, "/api/v1/parent/leaves", r.Token, map[string]any{"student_id": f.child.ID}).Status)
	require.Equal(t, 403, f.h.PostJSONWithToken(t, retainedChildren+"/bind", r.Token, map[string]string{"student_no": "T2026001"}).Status)
	require.Equal(t, 403, f.h.Get(t, "/api/v1/parent/growth/album", r.Token).Status)
	require.Equal(t, 403, f.h.Do(t, "DELETE", retainedChildren+"/"+strconv.FormatUint(f.child.ID, 10), r.Token, nil).Status)
	req := httptest.NewRequest(http.MethodGet, retainedAlbums, nil)
	req.Header.Set("Authorization", "Bearer "+r.Token)
	req.Header.Set("Upgrade", "websocket")
	out := httptest.NewRecorder()
	f.h.Engine.ServeHTTP(out, req)
	require.Equal(t, 403, out.Code)
	fresh := refreshOK(t, f.h, r.RefreshToken)
	f.readAlbum(t, fresh.Token, detail)
	now = now.Add(time.Millisecond)
	require.Equal(t, 401, f.h.Get(t, detail, fresh.Token).Status)
	require.Equal(t, 401, refreshRequest(t, f.h, fresh.RefreshToken).Status)
	requireSessionFailure(t, f.h.PostJSON(t, "/api/v1/auth/login/wechat", f.credentials("parent", f.oid)), 409)
}

func TestDedicatedSessionRetainedLogin(t *testing.T) {
	f := newRetainedFamily(t)
	old := f.login("parent", f.oid)
	f.graduate(t)
	require.Equal(t, 401, f.h.Get(t, "/api/v1/parent/home/ping", old.Token).Status)
	require.Equal(t, 401, refreshRequest(t, f.h, old.RefreshToken).Status)
	restricted := func(res *authharness.Response) service.LoginResult {
		t.Helper()
		require.Equal(t, 200, res.Status)
		var wire map[string]any
		res.DecodeData(t, &wire)
		require.Equal(t, true, wire["album_read_only"])
		var out service.LoginResult
		res.DecodeData(t, &out)
		require.Equal(t, service.UserInfo{ID: f.contact.UserID, Roles: []service.RoleInfo{{Role: "parent", KindergartenID: &f.kg.ID}}}, *out.User)
		require.Equal(t, 403, f.h.Get(t, "/api/v1/parent/home/ping", out.Token).Status)
		require.Equal(t, 403, f.h.Get(t, "/api/v1/common/user/profile", out.Token).Status)
		require.Equal(t, 403, f.h.PutJSONWithToken(t, "/api/v1/common/user/profile", out.Token, map[string]any{"nickname": "禁止修改"}).Status)
		require.Equal(t, 200, f.h.Get(t, "/api/v1/common/consent", out.Token).Status)
		return out
	}
	first := restricted(f.h.PostJSON(t, "/api/v1/auth/login/wechat", f.credentials("parent", f.oid)))
	require.True(t, first.ConsentRequired)
	f.consent(t, &first)
	next := restricted(refreshRequest(t, f.h, first.RefreshToken))
	require.False(t, next.ConsentRequired)
	require.Equal(t, 200, f.h.PostJSONWithToken(t, "/api/v1/auth/logout", next.Token, map[string]string{"refresh_token": next.RefreshToken}).Status)
	require.Equal(t, 401, refreshRequest(t, f.h, next.RefreshToken).Status)
}

func TestDedicatedSessionRetainedSiblings(t *testing.T) {
	f := newRetainedFamily(t)
	detail := f.seedAlbum(t)
	sibling := seedSupportChild(t, f.h, f.kg, f.contact.UserID, "在读同胞")
	f.graduate(t)
	r := f.login("parent", f.oid)
	require.False(t, r.AlbumReadOnly)
	f.consent(t, r)
	f.readAlbum(t, r.Token, detail)
	oldID := strconv.FormatUint(f.child.ID, 10)
	current := "?student_id=" + strconv.FormatUint(sibling.ID, 10)
	res := f.h.Get(t, retainedChildren, r.Token)
	require.Equal(t, 200, res.Status)
	var data struct{ List []map[string]any }
	res.DecodeData(t, &data)
	require.Len(t, data.List, 2)
	require.Equal(t, map[string]any{"id": float64(f.child.ID), "name": f.child.Name, "album_read_only": true, "is_current": false}, data.List[0])
	require.Equal(t, float64(sibling.ID), data.List[1]["id"])
	require.NotContains(t, data.List[1], "album_read_only")
	require.Equal(t, false, data.List[1]["is_current"])
	require.Equal(t, 422, f.h.Get(t, retainedAlbums, r.Token).Status)
	require.Equal(t, 422, f.h.Get(t, retainedAlbums+current+"&student_id="+oldID, r.Token).Status)
	require.Equal(t, 404, f.h.Get(t, detail+current, r.Token).Status)
	require.Equal(t, 422, f.h.Get(t, "/api/v1/parent/home/overview", r.Token).Status)
	for _, path := range []string{"/home/overview", "/growth/album", "/student/profile"} {
		require.Equal(t, 403, f.h.Get(t, "/api/v1/parent"+path+"?student_id="+oldID, r.Token).Status, path)
	}
	require.Equal(t, 403, f.h.PutJSONWithToken(t, "/api/v1/parent/student/profile?student_id="+oldID, r.Token, map[string]any{"address": "禁止修改"}).Status)
	require.Equal(t, 404, f.h.Do(t, "DELETE", retainedChildren+"/"+oldID, r.Token, nil).Status)
	require.Equal(t, 200, f.h.Get(t, "/api/v1/parent/student/profile"+current, r.Token).Status)
	// Expiry alone does not change the remaining child's membership.
	require.NoError(t, f.h.DB.Model(&f.child).Update("status_changed_at", time.Now().Add(-91*24*time.Hour)).Error)
	require.Equal(t, 403, f.h.Get(t, detail+"?student_id="+oldID, r.Token).Status)
	res = f.h.Get(t, retainedChildren, r.Token)
	require.Equal(t, 200, res.Status)
	require.NotContains(t, string(res.Body), f.child.Name)
	require.Contains(t, string(res.Body), sibling.Name)
	require.False(t, refreshOK(t, f.h, r.RefreshToken).AlbumReadOnly)
}

func TestDedicatedSessionRetainedRequiresLiveRelationship(t *testing.T) {
	f := newRetainedFamily(t)
	db := f.h.DB
	rejectLogin := func() {
		t.Helper()
		requireSessionFailure(t, f.h.PostJSON(t, "/api/v1/auth/login/wechat", f.credentials("parent", f.oid)), 409)
	}
	for _, tc := range []struct {
		status int
		stamp  any
	}{
		{2, nil}, {2, time.Now().Add(time.Hour)}, {2, time.Now().Add(-91 * 24 * time.Hour)}, {3, time.Now().Add(-time.Hour)},
	} {
		require.NoError(t, db.Model(&f.child).Updates(map[string]any{"status": tc.status, "status_changed_at": tc.stamp}).Error)
		rejectLogin()
	}
	require.NoError(t, db.Model(&f.child).Updates(map[string]any{"status": 0, "status_changed_at": nil}).Error)
	pending := f.login("parent", f.oid)
	require.True(t, pending.AlbumReadOnly)
	require.NoError(t, db.Model(&f.child).Update("status", 1).Error)
	require.Equal(t, 401, f.h.Get(t, retainedChildren, pending.Token).Status)
	require.Equal(t, 401, refreshRequest(t, f.h, pending.RefreshToken).Status)
	f.graduate(t)
	revoke := func(change func() error) {
		t.Helper()
		login := f.login("parent", f.oid)
		require.True(t, login.AlbumReadOnly)
		require.NoError(t, change())
		require.Equal(t, 401, f.h.Get(t, retainedChildren, login.Token).Status)
		require.Equal(t, 401, refreshRequest(t, f.h, login.RefreshToken).Status)
		rejectLogin()
	}
	revoke(func() error { return db.Model(f.contact).Update("confirmed", false).Error })
	require.NoError(t, db.Model(f.contact).Update("confirmed", true).Error)
	revoke(func() error {
		return db.Model(&domain.ParentProfile{}).Where("user_id=?", f.contact.UserID).Update("status", 2).Error
	})
	require.NoError(t, db.Model(&domain.ParentProfile{}).Where("user_id=?", f.contact.UserID).Update("status", 1).Error)
	revoke(func() error {
		return db.Where("user_id=? AND role='parent'", f.contact.UserID).Delete(&domain.UserRole{}).Error
	})
}
