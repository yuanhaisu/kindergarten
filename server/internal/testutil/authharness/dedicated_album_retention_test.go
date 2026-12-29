package authharness_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/pkg/response"
)

const albumDay = 24 * time.Hour
const albumAPI = "/api/v1/parent/class-albums"

type retainedAlbum struct {
	*privateMediaFixture
	now              time.Time
	sid, id          uint64
	oid, key, hidden string
	beforeSign       func()
}

func newRetainedAlbum(t *testing.T) *retainedAlbum {
	t.Helper()
	f := newPrivateMediaFixture(t)
	h, g := f.h, f.garden
	claims, err := auth.ParseAccess(h.Secret, f.parentLogin.Token)
	require.NoError(t, err)
	a := &retainedAlbum{privateMediaFixture: f, now: time.Now().UTC().Truncate(time.Second), sid: f.pc.CurrentStudent.ID, oid: claims.OpenID}
	// Pin only this fixture's grant clock. A test at exactly 90 days must
	// not accidentally run at 90 days plus the duration of several HTTP calls.
	db := h.DB.Session(&gorm.Session{NowFunc: func() time.Time { return a.now }})
	*h.Pairs = *service.NewPairService(db).WithDelivery(g.keys, issuance.Catalog{Directory: g.directory, Environment: "staging"})
	visible, unknown := f.upload(t, "teacher", "album"), f.upload(t, "teacher", "album")
	a.key, a.hidden = visible.FileURL, unknown.FileURL
	album, err := f.teacher.CreateAlbum(f.teacherCtx, f.tc, service.TeacherAlbumInput{Title: "合成留存相册", Category: "daily", AlbumDate: "2026-01-01", Photos: []service.TeacherAlbumPhotoInput{
		{FileID: visible.ID, StudentIDs: []uint64{a.sid}, SubjectsConfirmed: true},
		{FileID: unknown.ID},
	}})
	require.NoError(t, err)
	a.id = album["id"].(uint64)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.AlbumPhotoStudent{}, "photo_id IN (SELECT id FROM album_photos WHERE album_id=?)", a.id)
		h.HardDelete(t, &domain.AlbumStudent{}, "album_id=?", a.id)
		h.HardDelete(t, &domain.AlbumPhoto{}, "album_id=?", a.id)
		h.HardDelete(t, &domain.Album{}, "id=?", a.id)
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_consents WHERE actor_id=? AND kindergarten_id=?", f.pc.UserID, g.kg.ID).Error)
		require.NoError(t, h.DB.Exec("DELETE FROM dedicated_user_profiles WHERE user_id=?", f.pc.UserID).Error)
	})
	require.NoError(t, h.DB.Model(&domain.Album{}).Where("id=?", a.id).Update("status", domain.AlbumStatusPublished).Error)
	h.ParentPortal.SetModuleAuthorizer(mediaModules{})
	routes := h.Authenticated.Group("", middleware.RequireConsent(enforcedMediaConsent{h.Auth}))
	routes.GET("/ws", func(c *gin.Context) { c.Status(204) })
	routes.GET("/parent/students", h.Handler.ParentListStudents)
	routes.GET("/parent/class-albums", h.Handler.ParentListClassAlbums)
	routes.GET("/parent/class-albums/:id", func(c *gin.Context) {
		if a.beforeSign == nil {
			h.Handler.ParentGetClassAlbum(c)
			return
		}
		pc := f.family(t, c)
		data, err := f.parent.GetClassAlbum(c.Request.Context(), pc, a.id)
		require.NoError(t, err)
		a.beforeSign()
		response.OK(c, data)
	})
	routes.GET("/parent/student/profile", h.Handler.ParentStudentProfile)
	routes.PUT("/parent/student/profile", h.Handler.ParentUpdateStudentProfile)
	routes.GET("/parent/growth/album", h.Handler.ParentGrowthAlbum)
	routes.POST("/common/upload", func(c *gin.Context) { c.Status(204) })
	return a
}

func (a *retainedAlbum) set(t *testing.T, status int, age time.Duration) {
	t.Helper()
	var stamp any
	if age != 0 {
		stamp = a.now.Add(-age)
	}
	require.NoError(t, a.h.DB.Model(&domain.Student{}).Where("id=?", a.sid).Updates(map[string]any{"status": status, "status_changed_at": stamp}).Error)
}

func (a *retainedAlbum) login(t *testing.T, readonly bool) *service.LoginResult {
	t.Helper()
	res := a.h.PostJSON(t, "/api/v1/auth/login/wechat", a.garden.credentials("parent", a.oid))
	require.Equal(t, 200, res.Status)
	var out service.LoginResult
	res.DecodeData(t, &out)
	var wire map[string]any
	res.DecodeData(t, &wire)
	if readonly {
		require.Equal(t, true, wire["album_read_only"])
		require.Empty(t, out.User.Phone)
		require.Empty(t, out.User.Avatar)
		require.Empty(t, out.User.Nickname)
		require.Len(t, out.User.Roles, 1)
		require.Nil(t, out.User.Roles[0].ClassID)
	} else {
		require.NotEqual(t, true, wire["album_read_only"])
	}
	if out.ConsentRequired {
		for _, path := range []string{"/api/v1/parent/students", albumAPI} {
			denied := a.h.Get(t, path, out.Token)
			require.Equal(t, 403, denied.Status)
			require.Equal(t, middleware.ConsentRequiredCode, denied.EnvelopeCode(t))
		}
		consent := a.h.PostJSONWithToken(t, "/api/v1/common/consent", out.Token, map[string]string{"policy_version": out.CurrentPolicyVersion})
		require.Equal(t, 200, consent.Status)
	}
	return &out
}

func (a *retainedAlbum) pick(t *testing.T, token string, others int) {
	t.Helper()
	res := a.h.Get(t, "/api/v1/parent/students", token)
	require.Equal(t, 200, res.Status, string(res.Body))
	var data struct {
		List []map[string]any `json:"list"`
	}
	res.DecodeData(t, &data)
	require.Len(t, data.List, 1+others)
	for _, row := range data.List {
		if row["id"] != float64(a.sid) {
			continue
		}
		require.Equal(t, true, row["album_read_only"])
		require.NotEmpty(t, row["name"])
		require.NotContains(t, row, "avatar")
		require.NotContains(t, row, "gender")
		require.NotContains(t, row, "class_name")
		require.NotContains(t, row, "relation")
		return
	}
	t.Fatal("missing retained child")
}

func (a *retainedAlbum) read(t *testing.T, token string, expected int) {
	t.Helper()
	for _, route := range []string{albumAPI, albumAPI + "/" + strconv.FormatUint(a.id, 10)} {
		path := route + "?scope=all&student_id=" + strconv.FormatUint(a.sid, 10)
		res := a.h.Get(t, path, token)
		require.Equal(t, expected, res.Status, string(res.Body))
		body := strings.ReplaceAll(string(res.Body), "%2F", "/")
		if expected != 200 {
			require.NotContains(t, body, "Signature=")
			require.NotContains(t, body, a.key)
			continue
		}
		require.Contains(t, body, a.key)
		require.Contains(t, body, "Signature=")
		require.NotContains(t, body, a.hidden)
		require.Contains(t, body, `"visible_photo_count":1`)
		if route != albumAPI {
			require.Contains(t, body, `"file_url":"http`)
			require.Contains(t, body, `"thumb_url":"http`)
			require.Equal(t, 2, strings.Count(body, "Signature="))
		}
	}
}

func TestDedicatedAlbumRetentionOnlyChild(t *testing.T) {
	a := newRetainedAlbum(t)
	a.set(t, 2, 89*albumDay)
	// Previously full access must not be reused as a new, narrower grant.
	require.Equal(t, 401, a.h.Get(t, "/api/v1/parent/home/ping", a.parentLogin.Token).Status)
	r := a.login(t, true)
	a.pick(t, r.Token, 0)
	a.read(t, r.Token, 200)
	require.Equal(t, 200, a.h.Get(t, albumAPI, r.Token).Status)
	a.now = a.now.Add(albumDay)
	a.read(t, r.Token, 200)
	refreshed := refreshRequest(t, a.h, r.RefreshToken)
	require.Equal(t, 200, refreshed.Status)
	var next service.LoginResult
	refreshed.DecodeData(t, &next)
	var meta map[string]any
	refreshed.DecodeData(t, &meta)
	require.Equal(t, true, meta["album_read_only"])
	a.read(t, next.Token, 200)
	a.now = a.now.Add(time.Millisecond)
	a.read(t, next.Token, 401)
	require.Equal(t, 401, refreshRequest(t, a.h, next.RefreshToken).Status)
}

func TestDedicatedAlbumRetentionRestrictedScope(t *testing.T) {
	a := newRetainedAlbum(t)
	a.set(t, 2, 89*albumDay)
	r := a.login(t, true)
	for _, tc := range []struct{ method, path string }{
		{"GET", "/parent/home/ping"}, {"GET", "/parent/growth/album"}, {"GET", "/common/user/profile"},
		{"PUT", "/common/user/profile"}, {"POST", "/common/upload"}, {"GET", "/parent/student/profile"},
		{"PUT", "/parent/student/profile"}, {"DELETE", "/parent/students/" + strconv.FormatUint(a.sid, 10)},
	} {
		res := a.h.Do(t, tc.method, "/api/v1"+tc.path, r.Token, []byte(`{"nickname":"unwanted","gender":1,"address":"unwanted"}`))
		require.Equal(t, 403, res.Status, tc.path)
	}
	claims, err := auth.ParseAccess(a.h.Secret, r.Token)
	require.NoError(t, err)
	ctx, err := a.h.Auth.DedicatedRequest(context.Background(), claims)
	require.NoError(t, err)
	_, err = a.files.Upload(ctx, a.pc.UserID, a.pc.KindergartenID, mediaFile(t), "avatar")
	require.Error(t, err)
	_, err = a.h.Auth.GetProfile(ctx, a.pc.UserID, service.RoleScopeFromClaims(claims))
	require.Error(t, err)
	_, err = a.h.Auth.UpdateProfile(ctx, a.pc.UserID, "unwanted", 1, service.RoleScopeFromClaims(claims))
	require.Error(t, err)
	require.Equal(t, http.StatusOK, a.h.Get(t, "/api/v1/common/consent", r.Token).Status)
	_, err = a.h.Auth.RecordConsent(ctx, a.pc.UserID, service.CurrentPrivacyPolicyVersion, "parent", "", "")
	require.NoError(t, err)
	a.read(t, r.Token, 200)
	a.set(t, 1, 0)
	require.Equal(t, 401, a.h.Get(t, "/api/v1/parent/home/ping", r.Token).Status)
	require.Equal(t, 401, refreshRequest(t, a.h, r.RefreshToken).Status)
	full := a.login(t, false)
	require.Equal(t, 200, a.h.Get(t, "/api/v1/parent/home/ping", full.Token).Status)
}

func TestDedicatedAlbumRetentionSiblingDoesNotOpenOtherRights(t *testing.T) {
	a := newRetainedAlbum(t)
	sibling := seedSupportChild(t, a.h, a.garden.kg, a.pc.UserID, "在读同胞")
	a.set(t, 2, 89*albumDay)
	r := a.login(t, false)
	for _, tc := range []struct {
		status int
		age    time.Duration
	}{{2, 89 * albumDay}, {0, 0}, {2, 90 * albumDay}} {
		a.set(t, tc.status, tc.age)
		a.pick(t, r.Token, 1)
		a.read(t, r.Token, 200)
	}
	require.Equal(t, 422, a.h.Get(t, albumAPI, r.Token).Status)
	require.Equal(t, 403, a.h.Get(t, albumAPI+"?student_id="+strconv.FormatUint(sibling.ID, 10)+"9", r.Token).Status)
	qs := "?student_id=" + strconv.FormatUint(a.sid, 10)
	require.Equal(t, 403, a.h.Get(t, "/api/v1/parent/student/profile"+qs, r.Token).Status)
	denied := a.h.Do(t, http.MethodDelete, "/api/v1/parent/students/"+strconv.FormatUint(a.sid, 10), r.Token, nil)
	expectBusiness(t, denied, http.StatusNotFound, nil)
	require.Equal(t, 40400, denied.EnvelopeCode(t))
	assertRowCount(t, a.h, &domain.StudentParent{}, 1, "user_id=? AND student_id=?", a.pc.UserID, a.sid)
	require.Equal(t, 403, a.h.PutJSONWithToken(t, "/api/v1/parent/student/profile"+qs, r.Token, map[string]any{"address": "unwanted"}).Status)
	require.Equal(t, 200, a.h.Get(t, "/api/v1/parent/student/profile?student_id="+strconv.FormatUint(sibling.ID, 10), r.Token).Status)
	a.beforeSign = func() { a.now = a.now.Add(time.Second) }
	res := a.h.Get(t, albumAPI+"/"+strconv.FormatUint(a.id, 10)+qs, r.Token)
	require.Equal(t, 403, res.Status, string(res.Body))
	require.NotContains(t, string(res.Body), "Signature=")
	a.beforeSign = nil
	for _, tc := range []struct {
		status int
		age    time.Duration
	}{{2, 91 * albumDay}, {2, 0}, {2, -albumDay}, {3, 1 * albumDay}} {
		a.set(t, tc.status, tc.age)
		a.read(t, r.Token, 403)
		res := a.h.Get(t, "/api/v1/parent/students", r.Token)
		require.Equal(t, 200, res.Status)
		require.NotContains(t, string(res.Body), a.pc.CurrentStudent.Name)
	}
}

func TestDedicatedAlbumRetentionAwaitingAndExpired(t *testing.T) {
	a := newRetainedAlbum(t)
	for _, tc := range []struct {
		status int
		age    time.Duration
	}{{2, 91 * albumDay}, {2, 0}, {2, -albumDay}, {3, 1 * albumDay}} {
		a.set(t, tc.status, tc.age)
		res := a.h.PostJSON(t, "/api/v1/auth/login/wechat", a.garden.credentials("parent", a.oid))
		require.Equal(t, 409, res.Status)
		require.NotContains(t, string(res.Body), "refresh_token")
	}
	a.set(t, 0, 0)
	r := a.login(t, true)
	a.pick(t, r.Token, 0)
	a.read(t, r.Token, 200)
	require.Equal(t, 403, a.h.Get(t, "/api/v1/parent/home/ping", r.Token).Status)
}

func TestDedicatedAlbumRetentionRejectsUpgrade(t *testing.T) {
	a := newRetainedAlbum(t)
	a.set(t, 2, 89*albumDay)
	r := a.login(t, true)
	require.Equal(t, 403, a.h.Get(t, "/api/v1/ws", r.Token).Status)
	req := httptest.NewRequest(http.MethodGet, albumAPI, nil)
	req.Header.Set("Authorization", "Bearer "+r.Token)
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "websocket")
	out := httptest.NewRecorder()
	a.h.Engine.ServeHTTP(out, req)
	require.Equal(t, 403, out.Code)
	require.NotContains(t, out.Body.String(), "Signature=")
}

func TestDedicatedAlbumRetentionMultipleRestrictedChildrenAndLogout(t *testing.T) {
	a := newRetainedAlbum(t)
	a.set(t, 2, 89*albumDay)
	sibling := seedSupportChild(t, a.h, a.garden.kg, a.pc.UserID, "待入学同胞")
	require.NoError(t, a.h.DB.Model(&domain.Student{}).Where("id=?", sibling.ID).Update("status", 0).Error)
	r := a.login(t, true)
	a.pick(t, r.Token, 1)
	require.Equal(t, 422, a.h.Get(t, albumAPI, r.Token).Status)
	require.Equal(t, 422, a.h.Get(t, albumAPI+"?student_id=invalid", r.Token).Status)
	a.read(t, r.Token, 200)
	res := a.h.Get(t, albumAPI+"/"+strconv.FormatUint(a.id, 10)+"?student_id="+strconv.FormatUint(sibling.ID, 10), r.Token)
	require.Equal(t, 404, res.Status)
	require.NotContains(t, string(res.Body), "Signature=")
	require.NotContains(t, string(res.Body), a.key)
	res = a.h.PostJSONWithToken(t, "/api/v1/common/consent", r.Token, map[string]string{"policy_version": service.CurrentPrivacyPolicyVersion})
	require.Equal(t, 200, res.Status)
	res = a.h.PostJSONWithToken(t, "/api/v1/auth/logout", r.Token, map[string]string{"refresh_token": r.RefreshToken})
	require.Equal(t, 200, res.Status)
	a.read(t, r.Token, 401)
	require.Equal(t, 401, refreshRequest(t, a.h, r.RefreshToken).Status)
}

func TestDedicatedAlbumRetentionDoesNotPermitNewBinding(t *testing.T) {
	a := newRetainedAlbum(t)
	const phone = "13800000027"
	target := a.garden.roster("parent", phone)
	pending := a.garden.pending("parent", uniqueOpenID("newfamily"))
	for _, status := range []int{0, 2} {
		res := a.h.DB.Exec("UPDATE students st JOIN student_parents sp ON sp.student_id = st.id SET st.status=?, st.status_changed_at=? WHERE sp.user_id=? AND st.kindergarten_id=?", status, a.now.Add(-89*albumDay), target.ID, a.garden.kg.ID)
		require.NoError(t, res.Error)
		require.EqualValues(t, 1, res.RowsAffected)
		code := uniqueCode("phone")
		a.h.WeChat.StubAppPhone(a.garden.app("parent"), code, phone)
		out := a.h.PostJSONWithToken(t, phoneBindPath, pending.Token, map[string]any{"wx_phone_code": code, "kindergarten_id": a.garden.kg.ID})
		require.Contains(t, []int{403, 404, 409}, out.Status)
		require.NotContains(t, string(out.Body), "refresh_token")
		a.garden.assertAudit(target.ID, "bind_parent_phone", 0)
	}
}

func TestDedicatedAlbumRetentionNeverUpgradesExistingSession(t *testing.T) {
	a := newRetainedAlbum(t)
	a.set(t, 2, 89*albumDay)
	r := a.h.PostJSON(t, "/api/v1/auth/login/wechat", a.garden.credentials("parent", a.oid))
	require.Equal(t, 200, r.Status)
	var login service.LoginResult
	r.DecodeData(t, &login)
	claims, err := auth.ParseAccess(a.h.Secret, login.Token)
	require.NoError(t, err)
	require.True(t, claims.Dedicated.AlbumReadOnly)
	ctx, err := a.h.Auth.DedicatedRequest(context.Background(), claims)
	require.NoError(t, err)
	a.set(t, 1, 0)
	// Re-enrollment must not turn an in-flight album request into a normal writer.
	change := a.h.DB.WithContext(ctx).Model(&domain.User{}).Where("id=?", a.pc.UserID).Update("nickname", "album-write")
	require.ErrorIs(t, change.Error, service.ErrTokenRevoked)
	require.ErrorIs(t, service.DedicatedWriteDenial(ctx), service.ErrTokenRevoked)
	assertRowCount(t, a.h, &domain.User{}, 0, "id=? AND nickname='album-write'", a.pc.UserID)
}

func TestDedicatedAlbumRetentionConsentRechecksFinalInstant(t *testing.T) {
	a := newRetainedAlbum(t)
	a.set(t, 2, 90*albumDay)
	r := a.h.PostJSON(t, "/api/v1/auth/login/wechat", a.garden.credentials("parent", a.oid))
	require.Equal(t, 200, r.Status)
	var login service.LoginResult
	r.DecodeData(t, &login)
	require.True(t, login.ConsentRequired)
	const hook = "dmp_test:late_album_expiry"
	fired := false
	require.NoError(t, a.h.DB.Callback().Create().Before("kindergarten:dedicated_write").Register(hook, func(q *gorm.DB) {
		if !fired && q.Statement.Table == "miniapp_consents" {
			fired = true
			a.now = a.now.Add(time.Millisecond)
		}
	}))
	defer func() { require.NoError(t, a.h.DB.Callback().Create().Remove(hook)) }()
	res := a.h.PostJSONWithToken(t, "/api/v1/common/consent", login.Token, map[string]string{"policy_version": login.CurrentPolicyVersion})
	require.True(t, fired)
	require.Equal(t, 401, res.Status, string(res.Body))
	var n int64
	require.NoError(t, a.h.DB.Table("miniapp_consents").Where("actor_id=? AND kindergarten_id=?", a.pc.UserID, a.garden.kg.ID).Count(&n).Error)
	require.Zero(t, n)
}

func TestDedicatedAlbumRetentionProtectsClass(t *testing.T) {
	for _, tc := range []struct {
		name   string
		status int
		age    time.Duration
	}{
		{"pending", 0, 0},
		{"first-day", 2, albumDay},
		{"last-instant", 2, 90 * albumDay},
	} {
		t.Run(tc.name, func(t *testing.T) {
			a := newRetainedAlbum(t)
			a.set(t, tc.status, tc.age)
			ctx := context.Background()
			kg, class := a.garden.kg.ID, a.pc.CurrentStudent.ClassID
			db := a.h.DB.Session(&gorm.Session{NowFunc: func() time.Time { return a.now }})
			repo := repository.NewClassRepo(db)
			login := a.login(t, true)
			a.read(t, login.Token, http.StatusOK)

			require.EqualError(t, repo.DeleteClassWithTeachers(ctx, kg, class), "CLASS_ALBUM_RETAINED")
			assertRowCount(t, a.h, &domain.Class{}, 1, "id=? AND kindergarten_id=?", class, kg)
			assertRowCount(t, a.h, &domain.ClassTeacher{}, 1, "class_id=? AND user_id=? AND status=1", class, a.tc.UserID)
			assertRowCount(t, a.h, &domain.DedicatedContact{}, 1, "kindergarten_id=? AND user_id=? AND role='teacher' AND auth_version=1", kg, a.tc.UserID)
			a.read(t, login.Token, http.StatusOK)
			relogin := a.login(t, true)
			a.pick(t, relogin.Token, 0)
			a.read(t, relogin.Token, http.StatusOK)
			require.Equal(t, 403, a.h.Get(t, "/api/v1/parent/home/ping", relogin.Token).Status)

			a.set(t, 2, 90*albumDay)
			a.now = a.now.Add(time.Second)
			require.NoError(t, repo.DeleteClassWithTeachers(ctx, kg, class))
			assertRowCount(t, a.h, &domain.Class{}, 0, "id=?", class)
			a.read(t, relogin.Token, http.StatusUnauthorized)
		})
	}
}
