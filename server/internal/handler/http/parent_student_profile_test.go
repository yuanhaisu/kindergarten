package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/testdb"
)

func TestParentStudentProfile_RejectsMalformedQueryBeforeService(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := &Handler{}
	r := gin.New()
	r.GET("/parent/student/profile", h.ParentStudentProfile)

	for _, tc := range []struct {
		name string
		raw  string
	}{
		{name: "malformed", raw: "abc"},
		{name: "zero", raw: "0"},
		{name: "negative", raw: "-1"},
		{name: "empty-before-single-child-auto-resolution", raw: ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, "/parent/student/profile?student_id="+tc.raw, nil)
			r.ServeHTTP(w, req)

			require.Equal(t, http.StatusUnprocessableEntity, w.Code)
			var body struct {
				Code int `json:"code"`
			}
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
			assert.Equal(t, 42200, body.Code)
		})
	}
}

func TestParentUpdateStudentProfile_RejectsQueryBodyDriftBeforeService(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := &Handler{}
	r := gin.New()
	r.PUT("/parent/student/profile", h.ParentUpdateStudentProfile)

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPut, "/parent/student/profile?student_id=1", strings.NewReader(`{"student_id":2,"health_note":"新备注"}`))
	req.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w, req)

	require.Equal(t, http.StatusUnprocessableEntity, w.Code)
	var body struct {
		Code    int    `json:"code"`
		Message string `json:"message"`
		Data    any    `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &body))
	assert.Equal(t, 42200, body.Code)
	assert.Contains(t, body.Message, "student_id")
	assert.Nil(t, body.Data)
}

func TestParentUpdateStudentProfile_RejectsMalformedBodyIDBeforeService(t *testing.T) {
	gin.SetMode(gin.TestMode)
	h := &Handler{}
	r := gin.New()
	r.PUT("/parent/student/profile", h.ParentUpdateStudentProfile)

	for _, body := range []string{`{"student_id":"abc"}`, `{"student_id":0}`, `{"student_id":-1}`, `{"student_id":null}`, `{"health_note":null}`} {
		t.Run(body, func(t *testing.T) {
			w := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodPut, "/parent/student/profile", strings.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			r.ServeHTTP(w, req)

			require.Equal(t, http.StatusUnprocessableEntity, w.Code)
			var envelope struct {
				Code int `json:"code"`
			}
			require.NoError(t, json.Unmarshal(w.Body.Bytes(), &envelope))
			assert.Equal(t, 42200, envelope.Code)
		})
	}
}

func TestParentUpdateStudentProfile_BodyChildBUpdatesOnlyB(t *testing.T) {
	const (
		kgID     uint64 = 997400
		classID  uint64 = 997410
		parentID uint64 = 997490
		childA   uint64 = 997200
		childB   uint64 = 997201
	)
	gin.SetMode(gin.TestMode)
	db := testdb.Open(t)
	ctx := context.Background()
	cleanup := func() {
		require.NoError(t, db.WithContext(ctx).Unscoped().Where("student_id IN ?", []uint64{childA, childB}).Delete(&domain.StudentParent{}).Error)
		require.NoError(t, db.WithContext(ctx).Unscoped().Where("user_id = ?", parentID).Delete(&domain.UserRole{}).Error)
		require.NoError(t, db.WithContext(ctx).Unscoped().Where("id IN ?", []uint64{childA, childB}).Delete(&domain.Student{}).Error)
		require.NoError(t, db.WithContext(ctx).Unscoped().Where("id = ?", classID).Delete(&domain.Class{}).Error)
		require.NoError(t, db.WithContext(ctx).Unscoped().Where("id = ?", parentID).Delete(&domain.User{}).Error)
		require.NoError(t, db.WithContext(ctx).Unscoped().Where("id = ?", kgID).Delete(&domain.Kindergarten{}).Error)
	}
	cleanup()
	t.Cleanup(cleanup)

	require.NoError(t, db.WithContext(ctx).Create(&domain.Kindergarten{BaseModel: domain.BaseModel{ID: kgID}, Name: "HTTP 档案测试园"}).Error)
	require.NoError(t, db.WithContext(ctx).Create(&domain.Class{BaseModel: domain.BaseModel{ID: classID}, KindergartenID: kgID, Name: "HTTP 档案班", Status: 1}).Error)
	require.NoError(t, db.WithContext(ctx).Create(&domain.User{BaseModel: domain.BaseModel{ID: parentID}, Nickname: "HTTP 家长", Phone: "13800099711"}).Error)
	kg := kgID
	require.NoError(t, db.WithContext(ctx).Create(&domain.UserRole{UserID: parentID, Role: "parent", KindergartenID: &kg}).Error)
	for _, st := range []domain.Student{
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: childA}}, KindergartenID: kgID, ClassID: classID, Name: "HTTP 甲", HealthNote: "甲原备注", Birthday: time.Date(2022, 1, 1, 0, 0, 0, 0, time.UTC), EnrollDate: time.Date(2025, 9, 1, 0, 0, 0, 0, time.UTC), Status: 1},
		{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: childB}}, KindergartenID: kgID, ClassID: classID, Name: "HTTP 乙", HealthNote: "乙原备注", Birthday: time.Date(2021, 1, 1, 0, 0, 0, 0, time.UTC), EnrollDate: time.Date(2024, 9, 1, 0, 0, 0, 0, time.UTC), Status: 1},
	} {
		require.NoError(t, db.WithContext(ctx).Create(&st).Error)
		require.NoError(t, db.WithContext(ctx).Create(&domain.StudentParent{StudentID: st.ID, UserID: parentID, Relation: domain.RelationMother}).Error)
	}

	svc := service.NewParentPortalService(db, repository.NewParentRepo(db), repository.NewUserRoleRepo(db),
		repository.NewStudentRepo(db), repository.NewClassRepo(db), repository.NewPickupRepo(db),
		repository.NewCalendarRepo(db), repository.NewNoticeRepo(db))
	h := &Handler{parentPortalSvc: svc}
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set(middleware.CtxClaimsKey, &auth.AccessClaims{
			UserID: strconv.FormatUint(parentID, 10), Roles: []string{"parent"}, KindergartenID: kgID,
		})
		c.Next()
	})
	r.PUT("/parent/student/profile", h.ParentUpdateStudentProfile)

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPut, "/parent/student/profile", strings.NewReader(`{"student_id":997201,"health_note":"HTTP 更新乙"}`))
	req.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w, req)

	require.Equal(t, http.StatusOK, w.Code, w.Body.String())
	var envelope struct {
		Data struct {
			ID         uint64 `json:"id"`
			HealthNote string `json:"health_note"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &envelope))
	assert.Equal(t, childB, envelope.Data.ID)
	assert.Equal(t, "HTTP 更新乙", envelope.Data.HealthNote)

	var rowA, rowB domain.Student
	require.NoError(t, db.WithContext(ctx).First(&rowA, childA).Error)
	require.NoError(t, db.WithContext(ctx).First(&rowB, childB).Error)
	assert.Equal(t, "甲原备注", rowA.HealthNote)
	assert.Equal(t, "HTTP 更新乙", rowB.HealthNote)
}
