package response

import (
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"kindergarten-server/pkg/media"
)

func TestRequestMediaSeparatesCheckAndStudentIDs(t *testing.T) {
	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	const student = uint64(18446744073709551615)
	// The same key and generic ID must not collapse two different queue rows.
	pending := media.Reference{ID: student, StudentID: student, ClassID: 7, PickupRecordID: 8, Field: "avatar", Value: "private/avatar.jpg"}
	checked := media.Reference{ID: student, StudentID: 12, ClassID: 13, PickupRecordID: 14, Field: "avatar", Value: "private/avatar.jpg"}
	SetRequestMedia(c, func(refs []media.Reference) (map[media.Reference]string, bool) {
		require.Equal(t, []media.Reference{pending, checked}, refs)
		return map[media.Reference]string{pending: "signed"}, true
	})
	OK(c, gin.H{"list": []gin.H{
		{"id": 0, "student_id": student, "class_id": 7, "pickup_record_id": 8, "avatar": pending.Value},
		{"id": student, "student_id": 12, "class_id": 13, "pickup_record_id": 14, "avatar": checked.Value},
	}})
	require.Equal(t, 200, recorder.Code)
	body := recorder.Body.String()
	require.Contains(t, body, `"student_id":18446744073709551615`)
	require.Contains(t, body, `"id":18446744073709551615`)
	require.Contains(t, body, `"avatar":"signed"`)
	require.Contains(t, body, `"avatar":""`)
	require.NotContains(t, body, "private/")
}
