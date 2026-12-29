package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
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

type teacherContactPermissions struct {
	codes    []string
	wildcard bool
}

func (p *teacherContactPermissions) ResolveAdminCodes(_ context.Context, _, _ uint64) ([]string, bool, error) {
	return p.codes, p.wildcard, nil
}

func TestDedicatedContactParentView(t *testing.T) {
	tx := testdb.Open(t).Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { require.NoError(t, tx.Rollback().Error) })
	kg := domain.Kindergarten{Name: "contact-parents", AppChannel: domain.AppChannelDedicated}
	require.NoError(t, tx.Create(&kg).Error)
	user := domain.User{Nickname: "guardian", Phone: "13000000137"}
	require.NoError(t, tx.Create(&user).Error)
	role := domain.UserRole{KindergartenID: &kg.ID, UserID: user.ID, Role: "parent"}
	require.NoError(t, tx.Create(&role).Error)
	profile := domain.ParentProfile{UserID: user.ID, KindergartenID: kg.ID, Status: 1}
	require.NoError(t, tx.Create(&profile).Error)
	contact := domain.DedicatedContact{KindergartenID: kg.ID, UserID: user.ID, Role: "parent", Phone: "13084590138", Active: true}
	require.NoError(t, repository.NewDedicatedContactRepo(tx).Store(context.Background(), &contact))
	h := Handler{parentSvc: service.NewParentService(tx, repository.NewParentRepo(tx), repository.NewStudentRepo(tx), repository.NewUserRepo(tx), repository.NewUserRoleRepo(tx), repository.NewKindergartenRepo(tx), repository.NewOperationLogRepo(tx))}
	perms := &teacherContactPermissions{codes: []string{"parent:view", "teacher:manage"}}
	r := gin.New()
	g := r.Group("/api/v1/admin/parents")
	g.Use(func(c *gin.Context) {
		c.Set(middleware.CtxClaimsKey, &auth.AccessClaims{UserID: "999", KindergartenID: kg.ID, Roles: []string{"admin"}})
		c.Next()
	}, middleware.RequirePermission(perms))
	g.GET("", h.ListParents)
	g.GET("/:id", h.GetParent)
	path := fmt.Sprintf("/%d", user.ID)
	get := func(suffix string, status int) string {
		t.Helper()
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/parents"+suffix, nil)
		req.Header.Set("X-Permissions", "parent:manage")
		r.ServeHTTP(w, req)
		require.Equal(t, status, w.Code)
		return w.Body.String()
	}
	for _, suffix := range []string{"", path, "?keyword=0138"} {
		body := get(suffix, http.StatusOK)
		require.Contains(t, body, "130****0138")
		require.NotContains(t, body, "auth_version")
		require.NotContains(t, body, contact.Phone)
		require.NotContains(t, body, user.Phone)
	}
	for _, keyword := range []string{contact.Phone, "8459", user.Phone} {
		require.Contains(t, get("?keyword="+keyword, http.StatusOK), `"total":0`)
	}
	perms.codes = append(perms.codes, "parent:manage")
	require.Contains(t, get("?keyword="+contact.Phone, http.StatusOK), "auth_version")
	require.Contains(t, get(path, http.StatusOK), contact.Phone)
	require.Contains(t, get("?keyword="+user.Phone, http.StatusOK), `"total":0`)
	perms.codes = []string{"parent:view"}
	require.NoError(t, tx.Model(&kg).Update("app_channel", domain.AppChannelShared).Error)
	require.Contains(t, get(path, http.StatusOK), user.Phone)
	require.Contains(t, get("?keyword="+user.Phone, http.StatusOK), "guardian")
	require.NoError(t, tx.Model(&kg).Update("app_channel", domain.AppChannelDedicated).Error)
	perms.wildcard = true
	require.Contains(t, get(path, http.StatusOK), contact.Phone)
	require.NoError(t, tx.Delete(&role).Error)
	require.Contains(t, get("", http.StatusOK), `"total":0`)
	get(path, http.StatusNotFound)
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
		require.Contains(t, body, `"nickname":"teacher-name"`)
		require.NotContains(t, body, teacher.Nickname)
		require.Contains(t, body, "130****0132")
		for _, hidden := range []string{contact.Phone, teacher.Phone, "synthetic-id", "synthetic-certificate", "auth_version"} {
			require.NotContains(t, body, hidden)
		}
	}
	checkManager := func(local bool) {
		t.Helper()
		full := get(path, http.StatusOK)
		if local {
			require.Contains(t, full, `"nickname":"staff"`)
			require.Contains(t, full, "synthetic-id")
		} else {
			require.Contains(t, full, `"nickname":"teacher-name"`)
			require.NotContains(t, full, teacher.Nickname)
			require.NotContains(t, full, "synthetic-id")
		}
		for _, shown := range []string{contact.Phone, "synthetic-certificate", "auth_version"} {
			require.Contains(t, full, shown)
		}
		require.NotContains(t, full, teacher.Phone)
	}
	perms.codes = append(perms.codes, "teacher:manage")
	checkManager(false)
	perms.codes = nil
	perms.wildcard = true
	checkManager(false)
	// A new dedicated enrollment has no global login. Keep the positive
	// checks for a locally recorded ID and nickname alongside the legacy case.
	require.NoError(t, tx.Model(&domain.User{}).Where("id = ?", teacher.ID).UpdateColumn("phone", "").Error)
	checkManager(true)
	require.NoError(t, tx.Model(&domain.User{}).Where("id = ?", teacher.ID).UpdateColumn("phone", teacher.Phone).Error)
	// Same visible phone in each channel. Neither list membership nor total
	// may let a viewer distinguish teachers by the masked digits.
	other := domain.User{Nickname: "colleague", Phone: "13071230131"}
	require.NoError(t, tx.Create(&other).Error)
	require.NoError(t, tx.Create(&domain.UserRole{KindergartenID: &kg.ID, UserID: other.ID, Role: "teacher"}).Error)
	require.NoError(t, tx.Create(&domain.TeacherProfile{KindergartenID: kg.ID, UserID: other.ID, RealName: "other", JoinDate: time.Now()}).Error)
	second := domain.DedicatedContact{KindergartenID: kg.ID, UserID: other.ID, Phone: "13089450132", Role: "teacher", Active: true, Confirmed: true}
	require.NoError(t, repository.NewDedicatedContactRepo(tx).Store(context.Background(), &second))
	for _, channel := range []string{domain.AppChannelDedicated, domain.AppChannelShared} {
		t.Run(channel, func(t *testing.T) {
			require.NoError(t, tx.Model(&kg).Update("app_channel", channel).Error)
			search := func(keyword string, ids ...uint64) {
				t.Helper()
				var body struct {
					Data struct {
						List  []struct{ ID uint64 }
						Total int
					}
				}
				require.NoError(t, json.Unmarshal([]byte(get("?keyword="+keyword, http.StatusOK)), &body))
				require.Equal(t, len(ids), body.Data.Total)
				var found []uint64
				for _, row := range body.Data.List {
					found = append(found, row.ID)
				}
				require.ElementsMatch(t, ids, found)
			}
			phone, unrelated := second.Phone, other.Phone
			if channel == domain.AppChannelShared {
				phone, unrelated = other.Phone, second.Phone
			}
			perms.wildcard = false
			perms.codes = []string{"teacher:view", "parent:manage"}
			checkNames := func() {
				if channel == domain.AppChannelDedicated {
					search("staff")
					search("teacher-name", teacher.ID)
				} else {
					search("staff", teacher.ID)
				}
			}
			checkNames()
			search(phone[7:], teacher.ID, other.ID)
			search(phone[3:7])
			search(phone)
			perms.codes = append(perms.codes, "teacher:manage")
			search(phone, other.ID)
			search(unrelated)
			checkNames()
		})
	}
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

func TestDedicatedContactMoveAfterClassDeletion(t *testing.T) {
	db := testdb.Open(t)
	kg := domain.Kindergarten{Name: "adjust-snapshot", AppChannel: domain.AppChannelDedicated}
	require.NoError(t, db.Create(&kg).Error)
	t.Cleanup(func() { require.NoError(t, db.Unscoped().Delete(&kg).Error) })
	dst := domain.Class{KindergartenID: kg.ID, Name: "destination"}
	require.NoError(t, db.Create(&dst).Error)
	t.Cleanup(func() { require.NoError(t, db.Unscoped().Delete(&dst).Error) })

	// Preflight sees the old snapshot, but the current read inside the move
	// transaction must see the removal and report a missing class.
	tx := db.Begin()
	require.NoError(t, tx.Error)
	t.Cleanup(func() { require.NoError(t, tx.Rollback().Error) })
	var snapshot domain.Class
	require.NoError(t, tx.First(&snapshot, dst.ID).Error)
	require.NoError(t, db.Delete(&dst).Error)
	require.NoError(t, tx.First(&snapshot, dst.ID).Error)
	src := domain.Class{KindergartenID: kg.ID, Name: "source"}
	require.NoError(t, tx.Create(&src).Error)
	child := domain.Student{KindergartenID: kg.ID, ClassID: src.ID, Name: "child", Status: 1,
		Birthday: time.Date(2022, 2, 2, 0, 0, 0, 0, time.UTC), EnrollDate: time.Date(2026, 9, 1, 0, 0, 0, 0, time.UTC)}
	require.NoError(t, tx.Create(&child).Error)
	h := Handler{classSvc: service.NewClassService(repository.NewClassRepo(tx), repository.NewUserRoleRepo(tx), repository.NewOperationLogRepo(tx))}
	r := gin.New()
	r.POST("/classes/:id", func(c *gin.Context) {
		c.Set(middleware.CtxClaimsKey, &auth.AccessClaims{UserID: "999", KindergartenID: kg.ID, Roles: []string{"admin"}})
		h.AdjustClassStudents(c)
	})
	for _, mode := range []string{"move_in", "move_out"} {
		id, from := dst.ID, src.ID
		if mode == "move_out" {
			id, from = src.ID, dst.ID
		}
		body := fmt.Sprintf(`{"action":%q,"from_class_id":%d,"student_ids":[%d]}`, mode, from, child.ID)
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, fmt.Sprintf("/classes/%d", id), strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		r.ServeHTTP(w, req)
		require.Equal(t, http.StatusNotFound, w.Code, mode)
		require.JSONEq(t, `{"code":40400,"message":"班级不存在","data":null}`, w.Body.String())
		var saved domain.Student
		require.NoError(t, tx.First(&saved, child.ID).Error)
		require.Equal(t, src.ID, saved.ClassID)
	}
}
