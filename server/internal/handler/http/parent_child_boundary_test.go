package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/testdb"
)

func TestParentChildSelectionHTTP(t *testing.T) {
	gin.SetMode(gin.TestMode)
	db := testdb.Open(t).Begin()
	require.NoError(t, db.Error)
	t.Cleanup(func() { require.NoError(t, db.Rollback().Error) })

	kg := domain.Kindergarten{Name: "选孩测试园", AppChannel: domain.AppChannelDedicated}
	require.NoError(t, db.Create(&kg).Error)
	class := domain.Class{Name: "选孩测试班", KindergartenID: kg.ID, Status: 1}
	require.NoError(t, db.Create(&class).Error)
	parent := domain.User{Nickname: "选孩测试家长"}
	require.NoError(t, db.Create(&parent).Error)
	require.NoError(t, db.Create(&domain.UserRole{UserID: parent.ID, Role: "parent", KindergartenID: &kg.ID}).Error)
	child := func(name string) uint64 {
		t.Helper()
		st := domain.Student{
			Name: name, KindergartenID: kg.ID, ClassID: class.ID, Birthday: time.Now().AddDate(-4, 0, 0),
			EnrollDate: time.Now().AddDate(-1, 0, 0), Status: 1,
		}
		require.NoError(t, db.Create(&st).Error)
		require.NoError(t, db.Create(&domain.StudentParent{StudentID: st.ID, UserID: parent.ID, Relation: domain.RelationMother}).Error)
		return st.ID
	}
	a, b := child("甲"), child("乙")
	msg := domain.Message{
		UserID: parent.ID, KindergartenID: kg.ID, StudentID: b, Context: domain.MessageContextChild,
		Type: string(domain.MessageTypeGrowth), Title: "乙的提醒", Content: "仅乙可见",
	}
	require.NoError(t, db.Create(&msg).Error)
	h := &Handler{
		parentPortalSvc: service.NewParentPortalService(db, repository.NewParentRepo(db), repository.NewUserRoleRepo(db),
			repository.NewStudentRepo(db), repository.NewClassRepo(db), repository.NewPickupRepo(db),
			repository.NewCalendarRepo(db), repository.NewNoticeRepo(db)),
		msgSvc: service.NewMessageService(repository.NewMessageRepo(db)),
	}
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set(middleware.CtxClaimsKey, &auth.AccessClaims{
			UserID: strconv.FormatUint(parent.ID, 10), Roles: []string{"parent"}, KindergartenID: kg.ID,
			ClientScopeKind: domain.ClientScopeKindergarten, ClientScopeID: kg.ID,
		})
		c.Next()
	})
	r.GET("/parent/students", h.ParentListStudents)
	r.POST("/parent/students/bind", h.ParentBindStudent)
	r.GET("/parent/growth/feed", h.ParentGrowthFeed)
	r.GET("/parent/student/profile", h.ParentStudentProfile)
	r.PUT("/parent/home/switch-student", h.ParentSwitchStudent)
	r.DELETE("/parent/students/:id", h.ParentUnbindStudent)
	r.GET("/common/messages/:id", h.GetMessage)
	send := func(method, path, body string, status int) string {
		t.Helper()
		w := httptest.NewRecorder()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		r.ServeHTTP(w, req)
		require.Equal(t, status, w.Code, "%s %s", method, path)
		if status >= 400 {
			require.NotContains(t, w.Body.String(), "仅乙可见")
		}
		return w.Body.String()
	}

	selA, selB := fmt.Sprintf("?student_id=%d", a), fmt.Sprintf("?student_id=%d", b)
	msgPath := fmt.Sprintf("/common/messages/%d", msg.ID)
	for _, route := range []string{"/parent/growth/feed", "/parent/student/profile", msgPath} {
		for _, query := range []string{"?student_id=", "?student_id=0", "?student_id=bad", "?student_id=-1", "?student_id=18446744073709551616", selA + "&student_id=" + fmt.Sprint(b)} {
			send(http.MethodGet, route+query, "", http.StatusUnprocessableEntity)
		}
		send(http.MethodGet, route, "", http.StatusUnprocessableEntity)
	}

	list := send(http.MethodGet, "/parent/students", "", http.StatusOK)
	send(http.MethodPost, "/parent/students/bind", `{"student_no":"C-TEST"}`, http.StatusForbidden)
	var envelope struct {
		Data struct {
			List []struct {
				ID      uint64
				Current bool `json:"is_current"`
			} `json:"list"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal([]byte(list), &envelope))
	require.Len(t, envelope.Data.List, 2)
	for _, st := range envelope.Data.List {
		require.False(t, st.Current)
	}
	send(http.MethodGet, "/parent/students?student_id=0", "", http.StatusUnprocessableEntity)
	send(http.MethodGet, "/parent/students?student_id=999999999", "", http.StatusForbidden)
	body := fmt.Sprintf(`{"student_id":%d}`, b)
	send(http.MethodPut, "/parent/home/switch-student"+selA, body, http.StatusUnprocessableEntity)
	send(http.MethodPut, "/parent/home/switch-student", body, http.StatusOK)
	send(http.MethodGet, msgPath+selA, "", http.StatusNotFound)
	require.Contains(t, send(http.MethodGet, msgPath+selB, "", http.StatusOK), "仅乙可见")
	remove := fmt.Sprintf("/parent/students/%d", b)
	send(http.MethodDelete, remove+selA, "", http.StatusUnprocessableEntity)
	send(http.MethodGet, msgPath+selB, "", http.StatusOK)
	// This routing-only fixture has synthetic claims and no live session. A
	// dedicated write must refuse it. The successful HTTP delete with a real
	// signed session is covered by TestDedicatedSessionUnbindRevokesSnapshotInSameTransaction.
	send(http.MethodDelete, remove, "", http.StatusNotFound)
	send(http.MethodGet, msgPath+selB, "", http.StatusOK)
	// Revoke in the roster and verify the reader cannot reuse the old selection.
	change := db.Where("user_id=? AND student_id=?", parent.ID, b).Delete(&domain.StudentParent{})
	require.NoError(t, change.Error)
	require.EqualValues(t, 1, change.RowsAffected)
	send(http.MethodGet, msgPath+selB, "", http.StatusForbidden)
	send(http.MethodGet, "/parent/growth/feed"+selB, "", http.StatusForbidden)
	send(http.MethodGet, "/parent/growth/feed", "", http.StatusOK)
	send(http.MethodGet, msgPath+"?student_id=", "", http.StatusUnprocessableEntity)
}
