package authharness_test

import (
	"context"
	"encoding/json"
	"mime/multipart"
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
	admin.GET("/announcements", h.Handler.ListAnnouncements)
	admin.POST("/announcements", h.Handler.CreateAnnouncement)
	admin.GET("/announcements/:id", h.Handler.GetAnnouncement)
	admin.PUT("/announcements/:id", h.Handler.UpdateAnnouncement)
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

func TestDedicatedMediaAdminAnnouncementCoverPolicy(t *testing.T) {
	g := newDMPLab(t, authharness.New(t)).open()
	api := mediaAdminRoutes(g.h)
	shared := &dmpGarden{dmpLab: g.dmpLab, kg: seedKindergartenWithChannel(t, g.h, "shared", domain.AppChannelShared)}
	for _, garden := range []*dmpGarden{g, shared} {
		t.Run(garden.kg.AppChannel, func(t *testing.T) {
			editor := mediaEditor(t, garden, "announcement:view", "announcement:manage")
			res := api.Get(t, "/api/v1/admin/announcements?page=1&page_size=5", editor)
			require.Equal(t, 200, res.Status)
			var body struct {
				CoverUploadRequired *bool `json:"cover_upload_required"`
				List                []struct{ ID uint64 }
				Total               int
				Page                int
				PageSize            int `json:"page_size"`
			}
			res.DecodeData(t, &body)
			require.NotNil(t, body.List)
			require.Empty(t, body.List)
			require.Zero(t, body.Total)
			require.Equal(t, 1, body.Page)
			require.Equal(t, 5, body.PageSize)
			require.NotNil(t, body.CoverUploadRequired)
			require.Equal(t, garden == g, *body.CoverUploadRequired)
		})
	}
}

func TestDedicatedMediaAdminAnnouncementUploadPermission(t *testing.T) {
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	shared := &dmpGarden{dmpLab: g.dmpLab, kg: seedKindergartenWithChannel(t, h, "shared", domain.AppChannelShared)}
	grants := repository.NewAdminRepo(h.DB)
	roles := service.NewRoleService(h.DB, grants, repository.NewOperationLogRepo(h.DB))
	for _, tc := range []struct {
		name, code, revoke string
		garden             *dmpGarden
		allowed            bool
	}{
		{"viewer", "announcement:view", "", g, false},
		{"manager", "announcement:manage", "", g, true},
		{"wildcard", "*", "", g, true},
		{"revoked-before-upload", "announcement:manage", "before", g, false},
		{"revoked-during-upload", "announcement:manage", "during", g, false},
		{"shared-viewer", "announcement:view", "", shared, true},
	} {
		for _, path := range []string{"/api/v1/common/upload", "/api/v1/common/upload/batch"} {
			t.Run(tc.name+path, func(t *testing.T) {
				token := mediaEditor(t, tc.garden, tc.code)
				claims, err := auth.ParseAccess(h.Secret, token)
				require.NoError(t, err)
				uid, err := strconv.ParseUint(claims.UserID, 10, 64)
				require.NoError(t, err)
				kg := tc.garden.kg.ID
				store := &mediaStore{}
				files := service.NewFileService(repository.NewFileRepo(h.DB), store, nil)
				ctx, scoped, err := h.Auth.MediaContext(context.Background(), files, claims, path)
				require.NoError(t, err)
				require.Equal(t, tc.garden == g, scoped)
				revoke := func() {
					link, err := grants.FindUserAdminRole(ctx, uid, kg)
					require.NoError(t, err)
					require.NotNil(t, link)
					_, err = roles.UpdateRole(ctx, kg, uid, link.AdminRoleID, service.UpdateRoleReq{Permissions: []string{"announcement:view"}}, "", "")
					require.NoError(t, err)
				}
				switch tc.revoke {
				case "before":
					revoke()
				case "during":
					store.afterPut = revoke
				}

				var result any
				wantFiles := 1
				if path == "/api/v1/common/upload" {
					result, err = files.Upload(ctx, uid, kg, mediaFile(t), "announcement")
				} else {
					wantFiles = 2
					result, err = files.BatchUpload(ctx, uid, kg, []*multipart.FileHeader{mediaFile(t), mediaFile(t)}, "announcement")
				}
				if tc.allowed {
					require.NoError(t, err)
					require.NotNil(t, result)
				} else {
					require.ErrorIs(t, err, service.ErrMediaForbidden)
					require.Nil(t, result)
					wantFiles = 0
				}
				var count int64
				require.NoError(t, h.DB.Model(&domain.File{}).Where("user_id=? AND kindergarten_id=?", uid, kg).Count(&count).Error)
				require.Equal(t, int64(wantFiles), count)
				wantPuts := wantFiles
				if tc.revoke == "during" {
					wantPuts = 1 // The first object was sent before revocation. Never send a second.
				}
				require.Equal(t, wantPuts, store.puts)
			})
		}
	}
}

func TestDedicatedMediaAdminRetainsAnnouncementFiles(t *testing.T) {
	g := newDMPLab(t, authharness.New(t)).open()
	api := mediaAdminRoutes(g.h)
	a := mediaEditor(t, g, "announcement:view", "announcement:manage")
	b := mediaEditor(t, g, "announcement:view", "announcement:manage")
	cover := adminUpload(t, g, a, "announcement")
	file := adminUpload(t, g, a, "announcement")
	const path = "/api/v1/admin/announcements"
	t.Run("notice upload cannot be used for announcements", func(t *testing.T) {
		wrong := adminUpload(t, g, a, "notice")
		for _, payload := range []gin.H{
			{"title": "Wrong cover", "cover_url": wrong.FileURL},
			{"title": "Wrong attachment", "attachments": []*service.UploadResult{wrong}},
		} {
			require.Equal(t, 403, api.PostJSONWithToken(t, path, a, payload).Status)
		}
	})
	create := api.PostJSONWithToken(t, path, a, gin.H{
		"title": "Initial", "cover_url": cover.FileURL, "attachments": []*service.UploadResult{file},
	})
	require.Equal(t, 201, create.Status)
	var result struct{ ID uint64 }
	create.DecodeData(t, &result)
	id := result.ID
	t.Cleanup(func() {
		g.h.HardDelete(t, &domain.AnnouncementAttachment{}, "announcement_id=?", id)
		g.h.HardDelete(t, &domain.Announcement{}, "id=?", id)
	})
	detail := path + "/" + strconv.FormatUint(id, 10)
	read := func(t *testing.T) service.CreateAnnouncementReq {
		t.Helper()
		res := api.Get(t, detail, b)
		require.Equal(t, 200, res.Status)
		var got service.CreateAnnouncementReq
		res.DecodeData(t, &got)
		return got
	}
	original := read(t)
	require.Len(t, original.Attachments, 1)
	require.Contains(t, original.CoverURL, "Signature=")
	require.Contains(t, original.Attachments[0].FileURL, "Signature=")
	viewer := mediaEditor(t, g, "announcement:view")
	require.Equal(t, 403, api.PutJSONWithToken(t, detail, viewer, original).Status)
	t.Run("new announcement", func(t *testing.T) {
		require.Equal(t, 403, api.PostJSONWithToken(t, path, b, original).Status)
	})
	original.Title = "Edited"
	require.Equal(t, 200, api.PutJSONWithToken(t, detail, b, original).Status)
	current := read(t)
	require.Equal(t, "Edited", current.Title)
	require.Len(t, current.Attachments, 1)
	for key, ref := range map[string]string{cover.FileURL: current.CoverURL, file.FileURL: current.Attachments[0].FileURL} {
		u, err := url.Parse(ref)
		require.NoError(t, err)
		require.Equal(t, "/"+key, u.Path)
		require.NotEmpty(t, u.Query().Get("Signature"))
	}

	deny := func(t *testing.T, change gin.H) {
		t.Helper()
		change["title"] = "Rejected"
		require.Equal(t, 403, api.PutJSONWithToken(t, detail, b, change).Status)
		require.Equal(t, "Edited", read(t).Title)
	}
	att := current.Attachments[0]
	t.Run("duplicate", func(t *testing.T) {
		deny(t, gin.H{"attachments": []service.AnnouncementAttachmentIn{att, att}})
	})
	t.Run("cover cannot become an attachment", func(t *testing.T) {
		deny(t, gin.H{"attachments": []gin.H{{"file_url": current.CoverURL}}})
	})
	t.Run("attachment cannot become a cover", func(t *testing.T) {
		deny(t, gin.H{"cover_url": att.FileURL})
	})
	t.Run("linked to a different announcement", func(t *testing.T) {
		other := adminUpload(t, g, a, "announcement")
		created := api.PostJSONWithToken(t, path, a, gin.H{"title": "Other", "attachments": []*service.UploadResult{other}})
		require.Equal(t, 201, created.Status)
		var second struct{ ID uint64 }
		created.DecodeData(t, &second)
		t.Cleanup(func() {
			g.h.HardDelete(t, &domain.AnnouncementAttachment{}, "announcement_id=?", second.ID)
			g.h.HardDelete(t, &domain.Announcement{}, "id=?", second.ID)
		})
		deny(t, gin.H{"attachments": []*service.UploadResult{other}})
	})
	t.Run("different garden", func(t *testing.T) {
		other := seedKindergartenWithChannel(t, g.h, "other", domain.AppChannelDedicated)
		set := func(kg uint64) {
			require.NoError(t, g.h.DB.Model(&domain.File{}).Where("id=?", cover.ID).Update("kindergarten_id", kg).Error)
		}
		set(other.ID)
		t.Cleanup(func() { set(g.kg.ID) })
		deny(t, gin.H{"cover_url": current.CoverURL})
	})
	t.Run("unproven source", func(t *testing.T) {
		set := func(v any) {
			require.NoError(t, g.h.DB.Model(&domain.File{}).Where("id=?", file.ID).Update("source_role", v).Error)
		}
		set(nil)
		t.Cleanup(func() { set(auth.ClientScopeAdminWeb) })
		deny(t, gin.H{"attachments": current.Attachments})
	})
	t.Run("mixed and removed", func(t *testing.T) {
		next := adminUpload(t, g, b, "announcement")
		attachments := []service.AnnouncementAttachmentIn{{FileURL: next.FileURL}, att}
		require.Equal(t, 200, api.PutJSONWithToken(t, detail, b, gin.H{"attachments": attachments}).Status)
		require.Len(t, read(t).Attachments, 2)
		require.Equal(t, 200, api.PutJSONWithToken(t, detail, b, gin.H{"attachments": []gin.H{}, "cover_url": ""}).Status)
		cleared := read(t)
		require.Empty(t, cleared.Attachments)
		require.Empty(t, cleared.CoverURL)
		deny(t, gin.H{"attachments": current.Attachments})
	})
}
