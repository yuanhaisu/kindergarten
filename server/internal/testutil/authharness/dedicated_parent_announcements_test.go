package authharness_test

import (
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
)

// The home route serves school-wide announcements, including in a garden
// without any class-specific announcements. Never include scheduled content.
func TestDedicatedParentAnnouncementAudience(t *testing.T) {
	lab := newBusinessLab(t)
	g := lab.open()
	f := privateMediaInGarden(t, g)
	h, kg, uid := f.h, g.kg.ID, f.pc.UserID
	_, err := h.Auth.RecordConsent(f.parentCtx, uid, service.CurrentPrivacyPolicyVersion, "parent", "", "")
	require.NoError(t, err)
	t.Cleanup(func() {
		require.NoError(t, h.DB.Exec("DELETE FROM miniapp_consents WHERE actor_id=? AND kindergarten_id=?", uid, kg).Error)
	})

	editor := mediaEditor(t, g, "announcement:view", "announcement:manage")
	api := mediaAdminRoutes(h)
	add := func(payload gin.H) uint64 {
		t.Helper()
		res := api.PostJSONWithToken(t, "/api/v1/admin/announcements", editor, payload)
		require.Equal(t, 201, res.Status)
		var row struct{ ID uint64 }
		res.DecodeData(t, &row)
		require.NotZero(t, row.ID)
		t.Cleanup(func() { h.HardDelete(t, &domain.Announcement{}, "id=?", row.ID) })
		return row.ID
	}
	add(gin.H{"title": "staff only", "target_roles": []string{"teacher"}})
	add(gin.H{"title": "scheduled", "scheduled_at": time.Now().Add(time.Hour).UTC().Format(time.RFC3339)})
	update := func(id uint64, key string, value any) {
		t.Helper()
		res := h.DB.Model(&domain.Announcement{}).Where("id=?", id).UpdateColumn(key, value)
		require.NoError(t, res.Error)
		require.EqualValues(t, 1, res.RowsAffected)
	}
	update(add(gin.H{"title": "revoked"}), "status", domain.AnnouncementStatusRevoked)
	update(add(gin.H{"title": "invalid"}), "target_roles", "broken")
	update(add(gin.H{"title": "ambiguous"}), "target_roles", `"parent"`)
	update(add(gin.H{"title": "missing publication date"}), "published_at", nil)
	other := seedKindergartenWithChannel(t, h, "control", domain.AppChannelDedicated)
	update(add(gin.H{"title": "foreign"}), "kindergarten_id", other.ID)
	ordinary := add(gin.H{"title": "ordinary", "target_roles": []string{"parent"}})
	cover := adminUpload(t, g, editor, "announcement")
	id := add(gin.H{"title": "top", "is_top": true, "is_important": true, "cover_url": cover.FileURL})

	type item struct {
		ID          uint64
		CoverURL    string `json:"cover_url"`
		IsImportant bool   `json:"is_important"`
		PublishedAt string `json:"published_at"`
	}
	path := "/api/v1/parent/home/announcements" + studentQuery(f.pc.CurrentStudent.ID)
	read := func(extra string, total int) []item {
		t.Helper()
		var result struct {
			List  []item
			Total int
		}
		expectBusiness(t, h.Get(t, path+extra, f.parentLogin.Token), 200, &result)
		require.Equal(t, total, result.Total)
		return result.List
	}
	start := time.Now()
	rows := read("&limit=1", 2)
	require.Len(t, rows, 1)
	require.Equal(t, id, rows[0].ID)
	require.True(t, rows[0].IsImportant)
	_, err = time.Parse(time.RFC3339, rows[0].PublishedAt)
	require.NoError(t, err)
	growthPhotoExpiry(t, rows[0].CoverURL, cover.FileURL, "", start, time.Now())

	next := read("&page=2&page_size=1", 2)
	require.Len(t, next, 1)
	require.Equal(t, ordinary, next[0].ID)
	// The recipient scope changes after the page query but before signing.
	lab.beforeMedia = func() {
		lab.beforeMedia = nil
		update(id, "target_roles", `["teacher"]`)
	}
	changed := read("", 2)
	require.Nil(t, lab.beforeMedia)
	require.Len(t, changed, 2)
	require.True(t, strings.TrimSpace(changed[0].CoverURL) == "", "changed recipient was offered the cover")
	rows = read("", 1)
	require.Len(t, rows, 1)
	require.Equal(t, ordinary, rows[0].ID)
}
