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
	for _, channel := range []string{domain.AppChannelDedicated, domain.AppChannelShared} {
		t.Run(channel, func(t *testing.T) { checkChildSelectionHTTP(t, channel) })
	}
}

func checkChildSelectionHTTP(t *testing.T, channel string) {
	t.Helper()
	db := testdb.Open(t).Begin()
	require.NoError(t, db.Error)
	t.Cleanup(func() { require.NoError(t, db.Rollback().Error) })

	kg := domain.Kindergarten{Name: "选孩测试园", AppChannel: channel}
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
	scope, scopeID := domain.ClientScopeKindergarten, kg.ID
	if channel == domain.AppChannelShared {
		scope, scopeID = domain.ClientScopeShared, 0
	}
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set(middleware.CtxClaimsKey, &auth.AccessClaims{
			UserID: strconv.FormatUint(parent.ID, 10), Roles: []string{"parent"}, KindergartenID: kg.ID,
			ClientScopeKind: scope, ClientScopeID: scopeID,
		})
		c.Next()
	})
	r.GET("/parent/students", h.ParentListStudents)
	r.POST("/parent/students/bind", h.ParentBindStudent)
	r.GET("/parent/growth/feed", h.ParentGrowthFeed)
	r.DELETE("/parent/growth/feed/:id/like", h.ParentGrowthUnlike)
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
	// Both children are valid. A mistake in the selection must not remove
	// the like on a record targeted only at the sibling, or disclose it.
	entry := domain.GrowthDailyLog{KindergartenID: kg.ID, ClassID: class.ID, CreatorID: parent.ID,
		Date: time.Now(), TargetType: 2, Content: "仅乙可见"}
	require.NoError(t, db.Create(&entry).Error)
	require.NoError(t, db.Create(&domain.GrowthLogStudent{LogID: entry.ID, StudentID: b}).Error)
	require.NoError(t, db.Create(&domain.GrowthLike{LogID: entry.ID, UserID: parent.ID}).Error)
	unlike := fmt.Sprintf("/parent/growth/feed/%d/like", entry.ID)
	countLikes := func(want int64) {
		t.Helper()
		var n int64
		require.NoError(t, db.Model(&domain.GrowthLike{}).Where("log_id = ? AND user_id = ?", entry.ID, parent.ID).Count(&n).Error)
		require.Equal(t, want, n)
	}
	send(http.MethodDelete, unlike+selA, "", http.StatusNotFound)
	countLikes(1)
	send(http.MethodDelete, unlike+selB, "", http.StatusOK)
	countLikes(0)
	require.NoError(t, db.Delete(&entry).Error)
	send(http.MethodDelete, unlike+selB, "", http.StatusNotFound)

	msgPath := fmt.Sprintf("/common/messages/%d", msg.ID)
	remove := fmt.Sprintf("/parent/students/%d", b)
	if channel == domain.AppChannelShared {
		send(http.MethodGet, msgPath+selB, "", http.StatusOK)
		send(http.MethodDelete, remove+selA, "", http.StatusUnprocessableEntity)
		send(http.MethodGet, msgPath+selB, "", http.StatusOK)
		send(http.MethodDelete, remove, "", http.StatusOK)
		send(http.MethodDelete, remove, "", http.StatusNotFound)
		send(http.MethodDelete, "/parent/students/999999999", "", http.StatusNotFound)
		send(http.MethodGet, msgPath+selB, "", http.StatusForbidden)
		send(http.MethodGet, "/parent/growth/feed"+selB, "", http.StatusForbidden)
		send(http.MethodGet, "/parent/growth/feed", "", http.StatusOK)
		// A historic relation can be removed even though this child is no longer selectable.
		require.NoError(t, db.Model(&domain.Student{}).Where("id=?", a).Updates(map[string]any{
			"student_no": "FORMER", "status": 3, "avatar": "removed-avatar",
		}).Error)
		send(http.MethodGet, "/parent/student/profile"+selA, "", http.StatusForbidden)
		unlink := fmt.Sprintf("/parent/students/%d", a)
		send(http.MethodDelete, unlink, "", http.StatusOK)
		send(http.MethodDelete, unlink, "", http.StatusNotFound)
		body := send(http.MethodPost, "/parent/students/bind", `{"student_no":"FORMER"}`, http.StatusNotFound)
		require.NotContains(t, body, "removed-avatar")
		require.NotContains(t, body, "甲")
		return
	}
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
	// 专属园里只造角色和亲子行不足以接收消息。逐步补齐档案与授权，
	// 同一个消息在授权核实前不可见，核实后仍只能由对应孩子查看。
	send(http.MethodGet, msgPath+selB, "", http.StatusNotFound)
	profile := domain.ParentProfile{UserID: parent.ID, KindergartenID: kg.ID, Status: 1}
	require.NoError(t, db.Create(&profile).Error)
	send(http.MethodGet, msgPath+selB, "", http.StatusNotFound)
	contact := domain.DedicatedContact{
		UserID: parent.ID, KindergartenID: kg.ID, Role: domain.ClientRoleParent,
		Phone: fmt.Sprintf("136%08d", parent.ID), Active: true, Confirmed: false, AuthVersion: 1,
	}
	require.NoError(t, db.Create(&contact).Error)
	send(http.MethodGet, msgPath+selB, "", http.StatusNotFound)
	require.NoError(t, db.Model(&contact).Updates(map[string]any{"confirmed": true, "auth_version": 2}).Error)
	send(http.MethodGet, msgPath+selA, "", http.StatusNotFound)
	require.Contains(t, send(http.MethodGet, msgPath+selB, "", http.StatusOK), "仅乙可见")
	send(http.MethodDelete, remove+selA, "", http.StatusUnprocessableEntity)
	send(http.MethodGet, msgPath+selB, "", http.StatusOK)
	// A synthetic role claim alone cannot authorize a dedicated roster write.
	send(http.MethodDelete, remove, "", http.StatusNotFound)
	send(http.MethodGet, msgPath+selB, "", http.StatusOK)
	// 保留亲子关系时，停用家长档案也必须立即使这条消息不可见。
	require.NoError(t, db.Model(&profile).Update("status", 2).Error)
	send(http.MethodGet, msgPath+selB, "", http.StatusNotFound)
	require.NoError(t, db.Model(&profile).Update("status", 1).Error)
	send(http.MethodGet, msgPath+selB, "", http.StatusOK)
	// After a roster revocation the reader must not fall back to the sibling.
	change := db.Where("user_id=? AND student_id=?", parent.ID, b).Delete(&domain.StudentParent{})
	require.NoError(t, change.Error)
	require.EqualValues(t, 1, change.RowsAffected)
	send(http.MethodGet, msgPath+selB, "", http.StatusForbidden)
	send(http.MethodGet, "/parent/growth/feed"+selB, "", http.StatusForbidden)
	send(http.MethodGet, "/parent/growth/feed", "", http.StatusOK)
	send(http.MethodGet, msgPath+"?student_id=", "", http.StatusUnprocessableEntity)
}
