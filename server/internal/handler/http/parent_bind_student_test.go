package handler

import (
	"errors"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	gormlogger "gorm.io/gorm/logger"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
)

const (
	parentEnvelopeUserID         = uint64(9001)
	parentEnvelopeKindergartenID = uint64(4)
)

// 这些测试用 sqlmock 驱动真实 handler → service → repository 路径，不读取本地
// DB 配置，也不会因为 CI 没有 MySQL 而跳过；包络或门禁语义漂移时必须失败。
func newParentEnvelopeTestHandler(t *testing.T) (*gin.Engine, sqlmock.Sqlmock) {
	t.Helper()
	gin.SetMode(gin.TestMode)
	sqlDB, mock, err := sqlmock.New()
	require.NoError(t, err)
	db, err := gorm.Open(mysql.New(mysql.Config{
		Conn:                      sqlDB,
		SkipInitializeWithVersion: true,
	}), &gorm.Config{Logger: gormlogger.Default.LogMode(gormlogger.Silent)})
	require.NoError(t, err)
	t.Cleanup(func() {
		assert.NoError(t, mock.ExpectationsWereMet())
		_ = sqlDB.Close()
	})

	svc := service.NewParentPortalService(db,
		repository.NewParentRepo(db), repository.NewUserRoleRepo(db),
		repository.NewStudentRepo(db), repository.NewClassRepo(db),
		repository.NewPickupRepo(db), repository.NewCalendarRepo(db),
		repository.NewNoticeRepo(db))
	h := &Handler{parentPortalSvc: svc}

	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set(middleware.CtxClaimsKey, &auth.AccessClaims{
			UserID:         strconv.FormatUint(parentEnvelopeUserID, 10),
			Roles:          []string{"parent"},
			KindergartenID: parentEnvelopeKindergartenID,
		})
		c.Next()
	})
	r.GET("/parent/home/overview", h.ParentHomeOverview)
	r.GET("/parent/students", h.ParentListStudents)
	r.POST("/parent/students/bind", h.ParentBindStudent)
	return r, mock
}

func expectParentEnvelopeRole(t *testing.T, mock sqlmock.Sqlmock, found bool) {
	t.Helper()
	query := mock.ExpectQuery(regexp.QuoteMeta(
		"SELECT * FROM `user_roles` WHERE (user_id = ? AND role = ? AND kindergarten_id = ?) AND `user_roles`.`deleted_at` IS NULL ORDER BY `user_roles`.`id` LIMIT ?",
	)).WithArgs(int64(parentEnvelopeUserID), "parent", int64(parentEnvelopeKindergartenID), 1)
	rows := sqlmock.NewRows([]string{"id", "user_id", "role", "kindergarten_id"})
	if found {
		rows.AddRow(1, parentEnvelopeUserID, "parent", parentEnvelopeKindergartenID)
	}
	query.WillReturnRows(rows)
}

func expectParentEnvelopeChildren(t *testing.T, mock sqlmock.Sqlmock) *sqlmock.ExpectedQuery {
	t.Helper()
	// The joined child and the binding must both be live. Keep this exact
	// query on the empty and error paths so neither can hide a scope change.
	const query = "SELECT `student_parents`.`id`,`student_parents`.`created_at`,`student_parents`.`updated_at`,`student_parents`.`deleted_at`,`student_parents`.`student_id`,`student_parents`.`user_id`,`student_parents`.`relation`,`student_parents`.`is_primary` " +
		"FROM `student_parents` INNER JOIN students s ON s.id = student_parents.student_id AND s.kindergarten_id = ? AND s.deleted_at IS NULL " +
		"WHERE student_parents.user_id IN (?) AND `student_parents`.`deleted_at` IS NULL ORDER BY student_parents.user_id ASC, student_parents.student_id ASC"
	return mock.ExpectQuery("^"+regexp.QuoteMeta(query)+"$").WithArgs(int64(parentEnvelopeKindergartenID), int64(parentEnvelopeUserID))
}

func expectParentEnvelopeNoChildren(t *testing.T, mock sqlmock.Sqlmock) {
	t.Helper()
	expectParentEnvelopeChildren(t, mock).RowsWillBeClosed().
		WillReturnRows(sqlmock.NewRows([]string{"id", "student_id", "user_id", "relation", "is_primary"}))
}

func performParentEnvelopeRequest(r http.Handler, method, path, body string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	r.ServeHTTP(w, req)
	return w
}

func TestParentBindStudent_AmbiguousActualEnvelope(t *testing.T) {
	r, mock := newParentEnvelopeTestHandler(t)
	expectParentEnvelopeRole(t, mock, true)
	mock.ExpectBegin()
	mock.ExpectQuery("SELECT .*app_channel.*kindergartens.*JOIN user_roles.*(FOR SHARE|LOCK IN SHARE MODE)").
		WithArgs(parentEnvelopeUserID, parentEnvelopeKindergartenID, 1).
		WillReturnRows(sqlmock.NewRows([]string{"app_channel"}).AddRow("shared"))
	mock.ExpectQuery("SELECT .*students.*student_no.*FOR UPDATE").
		WithArgs("ABC", parentEnvelopeKindergartenID, 2).
		WillReturnRows(sqlmock.NewRows([]string{"id"}).AddRow(1).AddRow(2))
	mock.ExpectRollback()
	w := performParentEnvelopeRequest(r, http.MethodPost, "/parent/students/bind", `{"student_no":"ABC"}`)
	require.Equal(t, http.StatusConflict, w.Code)
	assert.JSONEq(t, `{"code":40902,"message":"学号重复，请联系园所核对","data":null}`, w.Body.String())
}

func TestParentBindStudent_NoParentRoleReturnsActualEnvelope(t *testing.T) {
	r, mock := newParentEnvelopeTestHandler(t)
	expectParentEnvelopeRole(t, mock, false)

	w := performParentEnvelopeRequest(r, http.MethodPost, "/parent/students/bind", `{"student_no":"ABC_123"}`)

	require.Equal(t, http.StatusForbidden, w.Code)
	assert.JSONEq(t,
		`{"code":40300,"message":"未绑定家长身份,请联系管理员","data":null}`,
		w.Body.String())
}

func TestParentBindStudent_DedicatedRejectsBeforeStudentLookup(t *testing.T) {
	r, mock := newParentEnvelopeTestHandler(t)
	expectParentEnvelopeRole(t, mock, true)
	mock.ExpectBegin()
	mock.ExpectQuery("SELECT .*app_channel.*kindergartens.*JOIN user_roles.*ur.deleted_at IS NULL.*(FOR SHARE|LOCK IN SHARE MODE)").
		WithArgs(parentEnvelopeUserID, parentEnvelopeKindergartenID, 1).
		WillReturnRows(sqlmock.NewRows([]string{"app_channel"}).AddRow("dedicated"))
	mock.ExpectRollback()
	w := performParentEnvelopeRequest(r, http.MethodPost, "/parent/students/bind", `{"student_no":"ABC_123"}`)
	require.Equal(t, http.StatusForbidden, w.Code)
	assert.JSONEq(t, `{"code":40300,"message":"请联系园方核实孩子与家长的关系","data":null}`, w.Body.String())
}

func TestParentBindStudent_RoleQueryErrorReturnsActualEnvelope(t *testing.T) {
	r, mock := newParentEnvelopeTestHandler(t)
	mock.ExpectQuery(regexp.QuoteMeta("SELECT * FROM `user_roles`")).
		WithArgs(int64(parentEnvelopeUserID), "parent", int64(parentEnvelopeKindergartenID), 1).
		WillReturnError(errors.New("role query failed"))

	w := performParentEnvelopeRequest(r, http.MethodPost, "/parent/students/bind", `{"student_no":"ABC_123"}`)

	require.Equal(t, http.StatusInternalServerError, w.Code)
	assert.JSONEq(t,
		`{"code":50000,"message":"绑定学生失败","data":null}`,
		w.Body.String())
}

func TestParentHomeOverview_NoParentRoleReturnsActualEnvelope(t *testing.T) {
	r, mock := newParentEnvelopeTestHandler(t)
	expectParentEnvelopeRole(t, mock, false)

	w := performParentEnvelopeRequest(r, http.MethodGet, "/parent/home/overview", "")

	require.Equal(t, http.StatusForbidden, w.Code)
	assert.JSONEq(t,
		`{"code":40300,"message":"未绑定孩子信息,请联系管理员","data":null}`,
		w.Body.String())
}

func TestParentHomeOverview_ZeroChildrenReturnsActualEnvelope(t *testing.T) {
	r, mock := newParentEnvelopeTestHandler(t)
	expectParentEnvelopeRole(t, mock, true)
	expectParentEnvelopeNoChildren(t, mock)

	w := performParentEnvelopeRequest(r, http.MethodGet, "/parent/home/overview", "")

	require.Equal(t, http.StatusForbidden, w.Code)
	assert.JSONEq(t,
		`{"code":40300,"message":"未绑定孩子信息,请联系管理员","data":null}`,
		w.Body.String())
}

func TestParentListStudents_NoParentRoleReturnsActualEnvelope(t *testing.T) {
	r, mock := newParentEnvelopeTestHandler(t)
	expectParentEnvelopeRole(t, mock, false)

	w := performParentEnvelopeRequest(r, http.MethodGet, "/parent/students", "")

	require.Equal(t, http.StatusForbidden, w.Code)
	assert.JSONEq(t,
		`{"code":40300,"message":"未绑定家长身份,请联系管理员","data":null}`,
		w.Body.String())
}

func TestParentListStudents_ZeroChildrenReturnsEmptyEnvelope(t *testing.T) {
	r, mock := newParentEnvelopeTestHandler(t)
	expectParentEnvelopeRole(t, mock, true)
	expectParentEnvelopeNoChildren(t, mock)

	w := performParentEnvelopeRequest(r, http.MethodGet, "/parent/students", "")

	require.Equal(t, http.StatusOK, w.Code)
	assert.JSONEq(t,
		`{"code":0,"message":"success","data":{"list":[]}}`,
		w.Body.String())
}

func TestParentListStudents_RepositoryQueryErrorsReturnActualEnvelope(t *testing.T) {
	for _, tc := range []struct {
		name  string
		setup func(*testing.T, sqlmock.Sqlmock)
	}{
		{
			name: "parent role query",
			setup: func(t *testing.T, mock sqlmock.Sqlmock) {
				mock.ExpectQuery(regexp.QuoteMeta("SELECT * FROM `user_roles`")).
					WithArgs(int64(parentEnvelopeUserID), "parent", int64(parentEnvelopeKindergartenID), 1).
					WillReturnError(errors.New("role query failed"))
			},
		},
		{
			name: "children query",
			setup: func(t *testing.T, mock sqlmock.Sqlmock) {
				expectParentEnvelopeRole(t, mock, true)
				expectParentEnvelopeChildren(t, mock).WillReturnError(errors.New("children query failed"))
			},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r, mock := newParentEnvelopeTestHandler(t)
			tc.setup(t, mock)

			w := performParentEnvelopeRequest(r, http.MethodGet, "/parent/students", "")

			require.Equal(t, http.StatusInternalServerError, w.Code)
			assert.JSONEq(t,
				`{"code":50000,"message":"获取孩子信息失败","data":null}`,
				w.Body.String())
		})
	}
}
