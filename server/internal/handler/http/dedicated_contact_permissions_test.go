package handler

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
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

type teacherContactPermissions struct {
	codes    []string
	wildcard bool
}

func (p *teacherContactPermissions) ResolveAdminCodes(_ context.Context, _, _ uint64) ([]string, bool, error) {
	return p.codes, p.wildcard, nil
}

func TestDedicatedContactTeacherView(t *testing.T) {
	tx := testdb.Open(t).Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { require.NoError(t, tx.Rollback().Error) })
	kg := domain.Kindergarten{Name: "test-contact-directory", AppChannel: domain.AppChannelDedicated}
	require.NoError(t, tx.Create(&kg).Error)
	teacher := domain.User{Nickname: "staff", Phone: "13000000131", IDCardNumber: "synthetic-id"}
	require.NoError(t, tx.Create(&teacher).Error)
	require.NoError(t, tx.Create(&domain.UserRole{KindergartenID: &kg.ID, UserID: teacher.ID, Role: "teacher"}).Error)
	profile := domain.TeacherProfile{KindergartenID: kg.ID, UserID: teacher.ID, RealName: "teacher-name", CertificateNo: "synthetic-certificate", JoinDate: time.Now()}
	require.NoError(t, tx.Create(&profile).Error)
	contact := domain.DedicatedContact{KindergartenID: kg.ID, UserID: teacher.ID, Phone: "13000000132", Role: "teacher", Active: true, Confirmed: true}
	require.NoError(t, repository.NewDedicatedContactRepo(tx).Store(context.Background(), &contact))
	svc := service.NewTeacherService(tx, repository.NewTeacherRepo(tx), repository.NewClassRepo(tx), repository.NewUserRepo(tx), repository.NewUserRoleRepo(tx), repository.NewKindergartenRepo(tx), repository.NewOperationLogRepo(tx), repository.NewTeacherInvitationRepo(tx), contactImageStub{}, nil)
	h := Handler{teacherSvc: svc}
	perms := &teacherContactPermissions{codes: []string{"teacher:view", "parent:manage"}}
	r := gin.New()
	g := r.Group("/api/v1/admin/teachers")
	g.Use(func(c *gin.Context) {
		c.Set(middleware.CtxClaimsKey, &auth.AccessClaims{UserID: "999", KindergartenID: kg.ID, Roles: []string{"admin"}})
		c.Next()
	}, middleware.RequirePermission(perms))
	g.GET("", h.ListTeachers)
	g.GET("/:id", h.GetTeacher)
	g.GET("/:id/invitation", h.GetTeacherInvitation)
	g.GET("/:id/invitation/qrcode", h.GetTeacherInviteQRCode)
	path := fmt.Sprintf("/%d", teacher.ID)
	get := func(suffix string, status int) string {
		t.Helper()
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/teachers"+suffix, nil)
		req.Header.Set("X-Permissions", "teacher:manage")
		r.ServeHTTP(w, req)
		require.Equal(t, status, w.Code)
		return w.Body.String()
	}
	for _, suffix := range []string{"", path} {
		body := get(suffix, http.StatusOK)
		require.Contains(t, body, "staff")
		require.Contains(t, body, "130****0132")
		for _, hidden := range []string{contact.Phone, teacher.Phone, "synthetic-id", "synthetic-certificate", "auth_version"} {
			require.NotContains(t, body, hidden)
		}
	}
	checkManager := func() {
		t.Helper()
		full := get(path, http.StatusOK)
		for _, shown := range []string{contact.Phone, "synthetic-id", "synthetic-certificate", "auth_version"} {
			require.Contains(t, full, shown)
		}
		require.NotContains(t, full, teacher.Phone)
	}
	perms.codes = append(perms.codes, "teacher:manage")
	checkManager()
	perms.codes = nil
	perms.wildcard = true
	checkManager()
	// Use the shared image adapter with a synthetic response. Even here a
	// read-only GET must not mint a new invitation or expose an existing one.
	require.NoError(t, tx.Model(&kg).Update("app_channel", domain.AppChannelShared).Error)
	perms.wildcard = false
	perms.codes = []string{"teacher:view"}
	get(path+"/invitation/qrcode", http.StatusForbidden)
	var count int64
	require.NoError(t, tx.Model(&domain.TeacherInvitation{}).Where("kindergarten_id=?", kg.ID).Count(&count).Error)
	require.Zero(t, count)
	perms.codes = []string{"teacher:manage"}
	get(path+"/invitation/qrcode", http.StatusOK)
	invitation := get(path+"/invitation", http.StatusOK)
	require.Contains(t, invitation, "\"token\"")
	perms.codes = []string{"teacher:view"}
	get(path+"/invitation", http.StatusForbidden)
	get(path+"/invitation/qrcode", http.StatusForbidden)
}
