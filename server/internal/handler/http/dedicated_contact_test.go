package handler

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/config"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/testdb"
)

// Fake only the final image, never invoke WeChat in the HTTP suite.
type contactImageStub struct{ service.WeChatAPI }

func (contactImageStub) GetWXACodeUnlimit(context.Context, string, string) ([]byte, error) {
	return []byte("image-contract"), nil
}
func (contactImageStub) GetParentWXACodeUnlimit(context.Context, string, string, string) ([]byte, error) {
	return []byte("image-contract"), nil
}
func (contactImageStub) CodeEnvVersion() string { return "trial" }

func TestDedicatedContactPrivateCodes(t *testing.T) {
	tx := testdb.Open(t).Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { require.NoError(t, tx.Rollback().Error) })
	kg := domain.Kindergarten{Name: "test-qr", AppChannel: domain.AppChannelShared}
	require.NoError(t, tx.Create(&kg).Error)
	teacher := domain.User{Nickname: "staff"}
	require.NoError(t, tx.Create(&teacher).Error)
	cl := domain.Class{Name: "test", KindergartenID: kg.ID}
	require.NoError(t, tx.Create(&cl).Error)
	require.NoError(t, tx.Create(&domain.UserRole{KindergartenID: &kg.ID, UserID: teacher.ID, Role: "teacher", ClassID: &cl.ID}).Error)
	require.NoError(t, tx.Create(&domain.TeacherProfile{UserID: teacher.ID, KindergartenID: kg.ID, Status: 1, JoinDate: time.Now()}).Error)
	task := domain.ParentTask{KindergartenID: kg.ID, ClassID: cl.ID, CreatorID: teacher.ID, Title: "test", Frequency: "daily", StartDate: time.Now(), EndDate: time.Now()}
	require.NoError(t, tx.Create(&task).Error)
	h := Handler{
		teacherSvc:       service.NewTeacherService(tx, nil, nil, nil, nil, nil, nil, repository.NewTeacherInvitationRepo(tx), contactImageStub{}, nil),
		teacherPortalSvc: service.NewTeacherPortalService(tx, nil, nil, nil, nil, nil, config.FaceConfig{}),
	}
	check := func(fn gin.HandlerFunc, id uint64, code int) {
		t.Helper()
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodGet, "/", nil)
		c.Params = gin.Params{{Key: "id", Value: strconv.FormatUint(id, 10)}}
		c.Set(middleware.CtxClaimsKey, &auth.AccessClaims{UserID: fmt.Sprint(teacher.ID), KindergartenID: kg.ID})
		fn(c)
		require.Equal(t, code, w.Code)
		require.Equal(t, "private, no-store", w.Header().Get("Cache-Control"))
	}
	check(h.GetTeacherInviteQRCode, teacher.ID, http.StatusOK)
	check(h.GetTeacherInvitation, teacher.ID, http.StatusOK)
	check(h.RegenerateTeacherInvitation, teacher.ID, http.StatusCreated)
	check(h.TeacherGetTaskShareCard, task.ID, http.StatusOK)
	check(h.GetTeacherInviteQRCode, 0, http.StatusUnprocessableEntity)
	check(h.TeacherGetTaskShareCard, 0, http.StatusUnprocessableEntity)
}

func TestDedicatedContactSupportErrors(t *testing.T) {
	for _, tc := range []struct {
		err    error
		status int
		hint   string
	}{
		{service.ErrDedicatedContactReview, http.StatusConflict, "核实"},
		{service.ErrDedicatedContactChanged, http.StatusConflict, "重新打开"},
		{service.ErrDedicatedContactInvalid, http.StatusUnprocessableEntity, "核实"},
		{service.ErrSupportIdentityRemains, http.StatusConflict, "解绑"},
		{service.ErrSupportPhoneConflict, http.StatusConflict, "占用"},
	} {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPost, "/", nil)
		supportErr(c, fmt.Errorf("private-data: %w", tc.err), "操作失败")
		require.Equal(t, tc.status, w.Code)
		require.Contains(t, w.Body.String(), tc.hint)
		require.NotContains(t, w.Body.String(), "private-data")
	}
}
