package response

import (
	"encoding/json"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"kindergarten-server/pkg/media"
)

func TestRequestMediaHonorsOnlyScopedDecisionsAndPreservesIDs(t *testing.T) {
	SetMediaSigner(func(string, bool) string { t.Fatal("request escaped to shared signer"); return "" })
	t.Cleanup(func() { SetMediaSigner(nil) })
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	const parent = uint64(18446744073709551615)
	SetRequestMedia(c, func(refs []media.Reference) (map[media.Reference]string, bool) {
		require.Len(t, refs, 4)
		approved := media.Reference{ID: 91, ParentID: parent, FileID: 27, Field: "file_url", Value: "private/image.jpg?Signature=old"}
		require.Contains(t, refs, approved)
		return map[media.Reference]string{approved: "fresh"}, true
	})
	nested := json.RawMessage(`{"id":91,"file_id":27,"file_url":"private/image.jpg?Signature=old","thumb_url":"private/other.jpg"}`)
	OK(c, map[string]any{"id": parent, "list": []any{nested}, "cover_urls": []any{"private/unknown.jpg", "private/extra.jpg"}})
	require.Equal(t, 200, recorder.Code)
	require.Contains(t, recorder.Body.String(), `"id":18446744073709551615`)
	require.Contains(t, recorder.Body.String(), `"file_url":"fresh"`)
	require.Contains(t, recorder.Body.String(), `"thumb_url":""`)
	require.NotContains(t, recorder.Body.String(), "private/")
	require.Contains(t, string(nested), "Signature=old")
}

func TestRequestMediaFailureDoesNotWriteUnfilteredResult(t *testing.T) {
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	SetRequestMedia(c, func([]media.Reference) (map[media.Reference]string, bool) {
		ErrUnavailable(c, "unavailable")
		return nil, false
	})
	Created(c, map[string]any{"avatar": "private/pic.jpg?x-oss-signature=old"})
	require.Equal(t, 503, recorder.Code)
	require.NotContains(t, recorder.Body.String(), "private/")
}

func TestDedicatedGuardPreventsSigningAfterSessionDenial(t *testing.T) {
	for _, mode := range []string{"before", "during"} {
		t.Run(mode, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(recorder)
			denied := mode == "before"
			calls := 0
			GuardSession(c, func() (int, Envelope) {
				if denied {
					return 401, Envelope{Code: 40100, Message: "session revoked"}
				}
				return 0, Envelope{}
			})
			SetRequestMedia(c, func(refs []media.Reference) (map[media.Reference]string, bool) {
				calls++
				denied = true
				return map[media.Reference]string{refs[0]: "private/signed"}, true
			})
			OK(c, map[string]any{"avatar": "private/user.jpg"})
			require.Equal(t, 401, recorder.Code)
			require.NotContains(t, recorder.Body.String(), "private/")
			require.Contains(t, recorder.Body.String(), `"data":null`)
			if mode == "before" {
				require.Zero(t, calls)
			} else {
				require.Equal(t, 1, calls)
			}
		})
	}
}
