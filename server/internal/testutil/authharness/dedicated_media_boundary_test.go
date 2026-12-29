package authharness_test

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
	"kindergarten-server/internal/service"
	"kindergarten-server/pkg/response"
)

// The DTO already exists and media authorization has started. Change only
// this fixture's evidence after the named business query finishes.
func afterMediaQuery(t *testing.T, db *gorm.DB, table string, change func()) func() {
	t.Helper()
	query := db.Callback().Query()
	const name = "test:media_signing_boundary"
	armed, fired := false, false
	require.NoError(t, query.After("gorm:query").Register(name, func(q *gorm.DB) {
		if armed && !fired && strings.Contains(q.Statement.SQL.String(), table) {
			fired = true
			change()
		}
	}))
	t.Cleanup(func() {
		require.NoError(t, query.Remove(name))
		require.True(t, fired, "the post-authorization change must run")
	})
	return func() { armed = true }
}

func TestDedicatedMediaSigningBoundaryEvidence(t *testing.T) {
	lab := newBusinessLab(t)
	g, other := lab.bindPair(uniqueOpenID("sign-boundary"))
	path, key := g.pendingHealthPhoto(t)
	control, controlKey := other.pendingHealthPhoto(t)
	read := func(t *testing.T, garden *businessGarden, path, key string) {
		t.Helper()
		var detail service.HealthCheckDetail
		start := time.Now()
		expectBusiness(t, lab.h.Get(t, path, garden.teacher.Token), 200, &detail)
		requireHealthPhoto(t, detail, key, domain.HealthCheckPending, start)
	}
	read(t, g, path, key)
	for _, tc := range []struct{ name, file string }{
		{"release", g.app("teacher") + ".1.json"},
		{"brand", fmt.Sprintf("brand-%d-b1.json", g.kg.ID)},
		{"credential", ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := g.app("teacher")
			before := g.keys[app]
			var restore, withdraw func()
			if tc.file == "" {
				withdraw = func() { delete(g.keys, app) }
				restore = func() { g.keys[app] = before }
			} else {
				file := filepath.Join(g.directory, tc.file)
				raw, err := os.ReadFile(file)
				require.NoError(t, err)
				withdraw = func() { require.NoError(t, os.Remove(file)) }
				restore = func() { require.NoError(t, os.WriteFile(file, raw, 0600)) }
			}
			t.Cleanup(restore)
			lab.beforeMedia = afterMediaQuery(t, lab.h.DB, "health_check_media", withdraw)
			t.Cleanup(func() { lab.beforeMedia = nil })
			res := lab.h.Get(t, path, g.teacher.Token)
			require.False(t, strings.Contains(string(res.Body), "Signature="), "evidence changed during health authorization")
			expectBusiness(t, res, 503, nil)
			require.Equal(t, 50300, res.EnvelopeCode(t))
			read(t, other, control, controlKey)
			if tc.name != "brand" { // Both roles depend on the same brand.
				expectBusiness(t, lab.h.Get(t, "/api/v1/parent/students", g.parent.Token), 200, nil)
			}
			restore()
			read(t, g, path, key)
		})
	}
}

func TestDedicatedMediaSigningBoundaryRetention(t *testing.T) {
	a := newRetainedAlbum(t)
	a.set(t, 2, 90*albumDay)
	login := a.login(t, true)
	a.read(t, login.Token, 200)
	a.beforeSign = afterMediaQuery(t, a.h.DB, "album_photos", func() {
		a.now = a.now.Add(time.Nanosecond)
	})
	path := fmt.Sprintf("%s/%d?student_id=%d", albumAPI, a.id, a.sid)
	res := a.h.Get(t, path, login.Token)
	require.False(t, strings.Contains(string(res.Body), "Signature="), "the retention grant expired during photo authorization")
	expectBusiness(t, res, 403, nil)
}

// Report changes on the credential read itself, after the per-photo checks.
// The approved photo and thumbnail require two independent signatures.
type signingBoundaryKeys struct {
	dmpKeys
	onRead func() bool
}

func (k *signingBoundaryKeys) DedicatedReady(target auth.WeChatTarget) bool {
	return k.dmpKeys.DedicatedReady(target) && (k.onRead == nil || k.onRead())
}

func TestDedicatedMediaSigningBoundaryBatch(t *testing.T) {
	a := newRetainedAlbum(t)
	a.set(t, 2, 90*albumDay)
	login := a.login(t, true)
	boundary := a.now
	path := fmt.Sprintf("%s/%d?student_id=%d", albumAPI, a.id, a.sid)
	keys := &signingBoundaryKeys{dmpKeys: a.garden.keys}
	*a.h.Pairs = *a.h.Pairs.WithDelivery(keys, issuance.Catalog{Directory: a.garden.directory, Environment: "staging"})
	for _, tc := range []struct {
		name   string
		at     int
		status int
	}{
		{"still-eligible", 0, 200},
		{"credential-before-second-signature", 2, 503},
		{"credential-before-return", 3, 503},
		{"expired-before-second-signature", 2, 403},
		{"expired-before-return", 3, 403},
	} {
		t.Run(tc.name, func(t *testing.T) {
			reads := 0
			a.beforeSign = afterMediaQuery(t, a.h.DB, "album_photos", func() {
				keys.onRead = func() bool {
					reads++
					if reads != tc.at {
						return true
					}
					if tc.status == 503 {
						return false
					}
					a.now = boundary.Add(time.Nanosecond)
					return true
				}
			})
			t.Cleanup(func() { keys.onRead = nil; a.beforeSign = nil; a.now = boundary })
			res := a.h.Get(t, path, login.Token)
			expectBusiness(t, res, tc.status, nil)
			if tc.status == 200 {
				require.Equal(t, 2, strings.Count(string(res.Body), "Signature="))
				require.Equal(t, 3, reads)
			} else {
				require.Equal(t, tc.at, reads, "the batch must stop on the first denial")
			}
		})
	}
}

// Repeated references can occur under different response objects. They
// share a signer call only after the resolver has checked each reference.
func TestDedicatedMediaSigningBoundaryRepeatedSources(t *testing.T) {
	f := newPrivateMediaFixture(t)
	file := f.upload(t, "teacher", "avatar")
	keys := &signingBoundaryKeys{dmpKeys: f.garden.keys}
	credentials, receipts := 0, 0
	*f.h.Pairs = *f.h.Pairs.WithDelivery(keys, issuance.Catalog{
		Directory: f.garden.directory, Environment: "staging", Now: func() time.Time {
			if keys.onRead != nil {
				receipts++
			}
			return time.Now()
		},
	})
	arm := afterMediaQuery(t, f.h.DB, "files", func() {
		keys.onRead = func() bool { credentials++; return true }
	})
	type group struct {
		ID    int                    `json:"id"`
		Files []service.UploadResult `json:"files"`
	}
	const copies = 32
	f.h.Authenticated.POST("/common/upload/batch", func(c *gin.Context) {
		groups := make([]group, copies+1)
		for i := range groups {
			groups[i] = group{ID: i + 1, Files: []service.UploadResult{*file}}
		}
		groups[copies].Files[0].ID++ // Same source, no matching upload.
		arm()
		response.OK(c, groups)
	})
	var groups []group
	res := f.h.PostJSONWithToken(t, "/api/v1/common/upload/batch", f.teacherLogin.Token, nil)
	expectBusiness(t, res, 200, &groups)
	require.Len(t, groups, copies+1)
	for i, group := range groups {
		require.Len(t, group.Files, 1)
		item := group.Files[0]
		if i == copies {
			require.True(t, item.FileURL == "" && item.ThumbURL == "")
		} else {
			require.True(t, strings.Contains(item.FileURL, "Signature=") && strings.Contains(item.ThumbURL, "Signature="))
		}
	}
	require.Equal(t, 3, credentials)
	require.Equal(t, 3, receipts)
}
