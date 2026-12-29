package response

import (
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"kindergarten-server/pkg/media"
)

// IDs are local to a table. A valid image attached to a child does not
// rescue an expired member profile that happens to have the same row ID.
func TestMemberAvatarKeepsSeparateObjectScope(t *testing.T) {
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	const key = "private/synthetic.jpg"
	SetRequestMedia(c, func(refs []media.Reference) (map[media.Reference]string, bool) {
		require.Len(t, refs, 3)
		require.NotEqual(t, refs[0], refs[1])
		require.NotEqual(t, refs[0], refs[2])
		return map[media.Reference]string{refs[0]: "signed-child"}, true
	})
	OK(c, []gin.H{
		{"id": 13, "name": "child", "avatar": key},
		{"id": 13, "nickname": "", "avatar": key},
		{"user_id": 13, "parent_name": "", "avatar": key},
	})
	require.Equal(t, 200, w.Code)
	require.Contains(t, w.Body.String(), `"avatar":"signed-child"`)
	require.NotContains(t, w.Body.String(), "private/")
	require.Equal(t, 1, strings.Count(w.Body.String(), "signed-child"))
}
