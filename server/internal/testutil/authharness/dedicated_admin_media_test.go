package authharness_test

import (
	"context"
	"encoding/json"
	"net/url"
	"strconv"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

const gardenInfo = "/api/v1/admin/kindergarten/info"

// Use the production permission check in addition to the harness's auth chain.
func mediaAdminRoutes(h *authharness.Harness) *authharness.Harness {
	r := gin.New()
	admin := r.Group("/api/v1/admin", h.Authenticated.Handlers...)
	admin.Use(middleware.RequirePermission(service.NewAdminAuthzService(repository.NewAdminRepo(h.DB), repository.NewUserRoleRepo(h.DB))))
	admin.GET("/kindergarten/info", h.Handler.GetKindergartenInfo)
	admin.PUT("/kindergarten/info", h.Handler.UpdateKindergartenInfo)
	return &authharness.Harness{Engine: r}
}

func mediaEditor(t *testing.T, g *dmpGarden, codes ...string) string {
	t.Helper()
	h, kg := g.h, g.kg.ID
	phone := uniquePhone()
	user := createAdminUser(t, h, phone, "Password@123", g.kg)
	grants := repository.NewAdminRepo(h.DB)
	roles := service.NewRoleService(h.DB, grants, repository.NewOperationLogRepo(h.DB))
	role, err := roles.CreateRole(context.Background(), kg, user.ID, service.CreateRoleReq{
		Name: "editor-" + strconv.FormatUint(user.ID, 10), Permissions: codes,
	}, "", "")
	require.NoError(t, err)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.UserAdminRole{}, "user_id=? AND kindergarten_id=?", user.ID, kg)
		h.HardDelete(t, &domain.AdminRolePermission{}, "role_id=?", role.ID)
		h.HardDelete(t, &domain.AdminRole{}, "id=?", role.ID)
		h.HardDelete(t, &domain.OperationLog{}, "user_id=? AND kindergarten_id=?", user.ID, kg)
		h.HardDelete(t, &domain.File{}, "user_id=?", user.ID)
	})
	require.NoError(t, grants.CreateUserAdminRole(context.Background(), &domain.UserAdminRole{UserID: user.ID, KindergartenID: kg, AdminRoleID: role.ID}))
	return adminLoginOK(t, h, phone, "Password@123").Token
}

func adminUpload(t *testing.T, g *dmpGarden, token, biz string) *service.UploadResult {
	t.Helper()
	claims, err := auth.ParseAccess(g.h.Secret, token)
	require.NoError(t, err)
	uid, err := strconv.ParseUint(claims.UserID, 10, 64)
	require.NoError(t, err)
	files := service.NewFileService(repository.NewFileRepo(g.h.DB), &mediaStore{}, nil)
	ctx, scoped, err := g.h.Auth.MediaContext(context.Background(), files, claims, "/api/v1/common/upload")
	require.NoError(t, err)
	require.True(t, scoped)
	result, err := files.Upload(ctx, uid, g.kg.ID, mediaFile(t), biz)
	require.NoError(t, err)
	return result
}

func TestDedicatedMediaAdminRetainsGardenLogo(t *testing.T) {
	g := newDMPLab(t, authharness.New(t)).open()
	api := mediaAdminRoutes(g.h)
	a, b := mediaEditor(t, g, "system:kindergarten"), mediaEditor(t, g, "system:kindergarten")
	logo := adminUpload(t, g, a, "logo")
	require.Equal(t, 200, api.PutJSONWithToken(t, gardenInfo, a, gin.H{"logo_url": logo.FileURL}).Status)

	read := func(key string) service.KindergartenInfoResp {
		t.Helper()
		res := api.Get(t, gardenInfo, b)
		require.Equal(t, 200, res.Status)
		var data service.KindergartenInfoResp
		res.DecodeData(t, &data)
		u, err := url.Parse(data.LogoURL)
		require.NoError(t, err)
		require.Equal(t, "/"+key, u.Path)
		require.NotEmpty(t, u.Query().Get("Signature"))
		return data
	}
	preview := read(logo.FileURL).LogoURL
	other := mediaEditor(t, g, "dashboard:view")
	require.Equal(t, 403, api.PutJSONWithToken(t, gardenInfo, other, gin.H{"logo_url": preview, "phone": "denied"}).Status)
	res := api.PutJSONWithToken(t, gardenInfo, b, gin.H{"logo_url": preview, "phone": "010-12345678"})
	require.Equal(t, 200, res.Status)
	require.Equal(t, "010-12345678", read(logo.FileURL).Phone)

	var log domain.OperationLog
	require.NoError(t, g.h.DB.Where("kindergarten_id=? AND action=?", g.kg.ID, "update_info").Last(&log).Error)
	var changed map[string]any
	require.NoError(t, json.Unmarshal([]byte(log.Detail), &changed))
	require.Equal(t, map[string]any{"phone": "010-12345678"}, changed)

	replace := adminUpload(t, g, b, "logo")
	require.Equal(t, 200, api.PutJSONWithToken(t, gardenInfo, b, gin.H{"logo_url": replace.FileURL}).Status)
	read(replace.FileURL)
	require.Equal(t, 200, api.PutJSONWithToken(t, gardenInfo, b, gin.H{"logo_url": ""}).Status)
	var cleared service.KindergartenInfoResp
	api.Get(t, gardenInfo, b).DecodeData(t, &cleared)
	require.Empty(t, cleared.LogoURL)
}

func TestDedicatedMediaAdminRejectsInvalidGardenLogo(t *testing.T) {
	lab := newDMPLab(t, authharness.New(t))
	g, other := lab.open(), lab.open()
	api := mediaAdminRoutes(g.h)
	a, b := mediaEditor(t, g, "system:kindergarten"), mediaEditor(t, g, "system:kindergarten")
	logo := adminUpload(t, g, a, "logo")
	require.Equal(t, 200, api.PutJSONWithToken(t, gardenInfo, a, gin.H{"logo_url": logo.FileURL, "phone": "old"}).Status)
	deny := func(t *testing.T, ref string) {
		t.Helper()
		res := api.PutJSONWithToken(t, gardenInfo, b, gin.H{"logo_url": ref, "phone": "new"})
		require.Equal(t, 403, res.Status)
		var info service.KindergartenInfoResp
		api.Get(t, gardenInfo, b).DecodeData(t, &info)
		require.Equal(t, "old", info.Phone)
	}
	t.Run("unlinked upload by another administrator", func(t *testing.T) {
		deny(t, adminUpload(t, g, a, "logo").FileURL)
	})
	t.Run("untrusted host with the same path", func(t *testing.T) {
		deny(t, "https://wrong.example/"+logo.FileURL)
	})
	t.Run("missing upload record", func(t *testing.T) {
		deny(t, "uploads/logo/unknown.jpg")
	})
	t.Run("own upload for another purpose", func(t *testing.T) {
		deny(t, adminUpload(t, g, b, "avatar").FileURL)
	})
	// Even the exact stored key cannot authorize a missing or invalid source.
	for _, tc := range []struct {
		name, field string
		bad, good   any
	}{
		{"other garden", "kindergarten_id", other.kg.ID, g.kg.ID},
		{"unknown source", "source_role", nil, auth.ClientScopeAdminWeb},
		{"wrong purpose", "biz_type", "avatar", "logo"},
		{"not an image", "file_type", "video", "image"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			set := func(v any) {
				require.NoError(t, g.h.DB.Model(&domain.File{}).Where("id=?", logo.ID).Update(tc.field, v).Error)
			}
			set(tc.bad)
			t.Cleanup(func() { set(tc.good) })
			deny(t, logo.FileURL)
		})
	}
	t.Run("previously linked", func(t *testing.T) {
		next := adminUpload(t, g, a, "logo")
		require.Equal(t, 200, api.PutJSONWithToken(t, gardenInfo, a, gin.H{"logo_url": next.FileURL}).Status)
		deny(t, logo.FileURL)
	})
}
