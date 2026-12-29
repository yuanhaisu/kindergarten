package authharness_test

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync/atomic"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
)

// Model a storage endpoint that knows one already-issued OSS V1 URL. It
// neither verifies signatures nor contacts OSS. The exclusive Expires
// boundary is a test assumption, not a measurement of provider or CDN time.
type simulatedPhoto struct {
	expires time.Time
	get     func(at time.Time, status int) string
	saved   string
}

func downloadPhoto(t *testing.T, raw, key, process string, start, end time.Time) simulatedPhoto {
	t.Helper()
	expires := growthPhotoExpiry(t, raw, key, process, start, end)
	issued, err := url.Parse(raw)
	require.True(t, err == nil && issued.User == nil && issued.Fragment == "")
	payload := "synthetic:" + process
	var clock atomic.Int64
	store := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.Host != issued.Host || r.RequestURI != issued.RequestURI() ||
			clock.Load() >= expires.Unix() {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		_, _ = io.WriteString(w, payload)
	}))
	t.Cleanup(store.Close)

	// Connect only to the loopback listener. Retain Host and the exact
	// escaped request target, with no proxy, redirect or URL in diagnostics.
	client := store.Client()
	client.Timeout = 5 * time.Second
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	request := func(host, target string, at time.Time, status int) string {
		t.Helper()
		clock.Store(at.Unix())
		req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, store.URL+target, nil)
		require.True(t, err == nil, "cannot construct loopback GET")
		req.Host = host
		res, err := client.Do(req)
		require.True(t, err == nil, "loopback GET failed")
		defer func() { _ = res.Body.Close() }()
		body, err := io.ReadAll(res.Body)
		require.NoError(t, err)
		require.Equal(t, status, res.StatusCode)
		if status == http.StatusOK {
			require.Equal(t, payload, string(body))
		} else {
			require.Empty(t, body)
		}
		return string(body)
	}
	get := func(at time.Time, status int) string {
		t.Helper()
		return request(issued.Host, issued.RequestURI(), at, status)
	}
	now := time.Now()
	request("other.invalid", issued.RequestURI(), now, 403)
	request(issued.Host, "/other"+issued.RequestURI(), now, 403)
	request(issued.Host, issued.EscapedPath(), now, 403)
	request(issued.Host, issued.RequestURI()+"&extra=1", now, 403)
	return simulatedPhoto{expires: expires, get: get, saved: get(now, 200)}
}

// TC-DMP-0017. Keep the old URLs and downloaded bytes aside while another
// session unlinks this child. Only the storage clock is advanced.
func TestDedicatedMediaAlbumRevocationSimulatedExpiry(t *testing.T) {
	require.Equal(t, time.Hour, service.PrivateMediaTTL)
	for i, name := range []string{"first", "second"} {
		t.Run(name, func(t *testing.T) {
			lab := newBusinessLab(t)
			h := lab.h
			oid := uniqueOpenID("media-window")
			a, b := lab.bindPair(oid)
			if i == 1 {
				a, b = b, a
			}
			own, control := a.publishAlbum(t), b.publishAlbum(t)
			sibling := seedSupportChild(t, h, a.kg, a.parentID, "另一班孩子")
			read := func(album *businessAlbum) service.UploadResult {
				t.Helper()
				var data struct{ Photos []service.UploadResult }
				calls := lab.mediaCalls
				expectBusiness(t, h.Get(t, album.parentPath(album.child.ID), album.parent.Token), 200, &data)
				require.Equal(t, calls+1, lab.mediaCalls)
				require.Equal(t, 2, len(data.Photos))
				requireAlbumPhoto(t, data.Photos[0], album.files[0].FileURL)
				return data.Photos[0]
			}
			login := func() *service.LoginResult {
				t.Helper()
				var session service.LoginResult
				expectBusiness(t, h.PostJSON(t, "/api/v1/auth/login/wechat", a.credentials("parent", oid)), 200, &session)
				a.checkSession(t, &session, "parent", a.parentID)
				return &session
			}
			otherSession := login()
			require.True(t, otherSession.Token != a.parent.Token)
			a.checkChildren(t, a.child.ID, sibling.ID)
			start := time.Now()
			photo := read(own)
			end := time.Now()
			key := own.files[0].FileURL
			original := downloadPhoto(t, photo.FileURL, key, "", start, end)
			thumb := downloadPhoto(t, photo.ThumbURL, key, "image/resize,w_200", start, end)

			path := fmt.Sprintf("%s/%d", childrenPath, a.child.ID)
			expectBusiness(t, h.Do(t, http.MethodDelete, path, otherSession.Token, nil), 200, nil)
			revoked := time.Now()
			assertRowCount(t, h, &domain.StudentParent{}, 0, "user_id=? AND student_id=?", a.parentID, a.child.ID)
			calls := lab.mediaCalls
			oldPath := own.parentPath(a.child.ID)
			expectBusiness(t, h.Get(t, oldPath, a.parent.Token), 401, nil)
			expectBusiness(t, refreshRequest(t, h, a.parent.RefreshToken), 401, nil)
			reconnected := login()
			expectBusiness(t, h.Get(t, oldPath, reconnected.Token), 403, nil)
			expectBusiness(t, h.Get(t, own.parentPath(sibling.ID), reconnected.Token), 404, nil)
			require.Equal(t, calls, lab.mediaCalls, "revoked requests reached the media resolver")
			a.parent = reconnected
			a.checkChildren(t, sibling.ID)
			read(control)

			for _, link := range []simulatedPhoto{original, thumb} {
				remaining := link.expires.Sub(revoked)
				require.Positive(t, remaining)
				require.LessOrEqual(t, remaining, time.Hour)
				link.get(revoked, 200)
				link.get(link.expires.Add(-time.Second), 200)
				link.get(link.expires, 403)
				link.get(link.expires.Add(time.Second), 403)
			}
			// Remote expiry cannot erase bytes already copied by a client.
			require.Equal(t, "synthetic:", original.saved)
			require.Equal(t, "synthetic:image/resize,w_200", thumb.saved)
			t.Logf("Simulated storage GET before/after unlink and expiry -1/0/+1s: 200/200/200/403/403. SDK V1 remaining at unlink: original=%s thumbnail=%s",
				original.expires.Sub(revoked), thumb.expires.Sub(revoked))
		})
	}
}
