package authharness_test

import (
	"context"
	"strconv"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

type withdrawnFamily struct {
	*dmpGarden
	oid     string
	contact *domain.DedicatedContact
	left    *domain.Student
	portal  *service.ParentPortalService
}

func newWithdrawnFamily(t *testing.T) *withdrawnFamily {
	t.Helper()
	h := authharness.New(t)
	g := newDMPLab(t, h).open()
	oid := uniqueOpenID("withdrawn")
	u := seedMember(t, h, g.app("parent"), oid, memberRole{"parent", g.kg})
	contact := g.member(u.ID, "parent", "13800000071") // One child remains enrolled.
	left := seedSupportChild(t, h, g.kg, u.ID, "已退学幼儿")
	require.NoError(t, h.DB.Model(left).Updates(map[string]any{"status": 3, "student_no": "L2026001"}).Error)
	portal := service.NewParentPortalService(h.DB, repository.NewParentRepo(h.DB), repository.NewUserRoleRepo(h.DB),
		repository.NewStudentRepo(h.DB), repository.NewClassRepo(h.DB), nil, nil, nil)
	return &withdrawnFamily{g, oid, contact, left, portal}
}

func (f *withdrawnFamily) request(token string) context.Context {
	f.t.Helper()
	claims, err := auth.ParseAccess(f.h.Secret, token)
	require.NoError(f.t, err)
	ctx, err := f.h.Auth.DedicatedRequest(context.Background(), claims)
	require.NoError(f.t, err)
	return ctx
}

func TestDedicatedSessionUnbindWithdrawnChild(t *testing.T) {
	f := newWithdrawnFamily(t)
	h, uid := f.h, f.contact.UserID
	first := f.login("parent", f.oid)
	id := strconv.FormatUint(f.left.ID, 10)
	path := "/api/v1/parent/students/" + id
	overview := "/api/v1/parent/home/overview?student_id=" + id
	list, err := f.portal.ResolveContextAllowEmpty(f.request(first.Token), uid, f.kg.ID, nil)
	require.NoError(t, err)
	require.Len(t, list.Students, 1)
	require.NotEqual(t, f.left.ID, list.Students[0].ID)
	require.Equal(t, 403, h.Get(t, overview, first.Token).Status)
	deleted := h.Do(t, "DELETE", path, first.Token, nil)
	require.Equal(t, 200, deleted.Status, string(deleted.Body))
	require.NotContains(t, string(deleted.Body), f.left.Name)
	require.Equal(t, 401, h.Do(t, "DELETE", path, first.Token, nil).Status)
	require.Equal(t, 401, refreshRequest(t, h, first.RefreshToken).Status)
	next := f.login("parent", f.oid)
	require.Equal(t, 404, h.Do(t, "DELETE", path, next.Token, nil).Status)
	ctx := f.request(next.Token)
	pc, err := f.portal.ResolveBindContext(ctx, uid, f.kg.ID)
	require.NoError(t, err)
	_, err = f.portal.BindStudent(ctx, pc, "L2026001")
	require.ErrorIs(t, err, service.ErrParentForbidden)
	require.Equal(t, 403, h.Get(t, overview, next.Token).Status)
}

func TestDedicatedSessionUnbindWithdrawnScope(t *testing.T) {
	f := newWithdrawnFamily(t)
	h := f.h
	another := seedMember(t, h, f.app("parent"), uniqueOpenID("another"), memberRole{"parent", f.kg})
	other := seedSupportChild(t, h, f.kg, another.ID, "另一家庭")
	away := seedSupportChild(t, h, f.dmpLab.open().kg, f.contact.UserID, "另一园")
	require.NoError(t, h.DB.Model(&domain.Student{}).Where("id IN ?", []uint64{other.ID, away.ID}).Update("status", 3).Error)
	token := f.login("parent", f.oid).Token
	path := func(id uint64) string { return "/api/v1/parent/students/" + strconv.FormatUint(id, 10) }
	for _, target := range []*domain.Student{other, away} {
		resp := h.Do(t, "DELETE", path(target.ID), token, nil)
		require.Equal(t, 404, resp.Status)
		require.NotContains(t, string(resp.Body), target.Name)
	}
	conflict := path(f.left.ID) + "?student_id=" + strconv.FormatUint(other.ID, 10)
	require.Equal(t, 422, h.Do(t, "DELETE", conflict, token, nil).Status)
	require.Equal(t, 200, h.Do(t, "DELETE", path(f.left.ID), token, nil).Status)
	assertRowCount(t, h, &domain.StudentParent{}, 2, "student_id IN ?", []uint64{other.ID, away.ID})
}

func TestDedicatedSessionUnbindWithdrawnConcurrent(t *testing.T) {
	f := newWithdrawnFamily(t)
	session := f.login("parent", f.oid)
	// Both requests have already resolved the same relationship before either writes.
	prepare := func() func() error {
		ctx := f.request(session.Token)
		pc, err := f.portal.ResolveUnbindContext(ctx, f.contact.UserID, f.kg.ID, f.left.ID)
		require.NoError(t, err)
		return func() error { return f.portal.UnbindStudent(ctx, pc, f.left.ID) }
	}
	first, second := prepare(), prepare()
	result := make(chan error, 1)
	go func() { result <- first() }()
	a, b := second(), <-result
	if a != nil {
		a, b = b, a
	}
	require.NoError(t, a)
	require.ErrorIs(t, b, service.ErrTokenRevoked)
	assertRowCount(t, f.h, &domain.DedicatedContact{}, 1, "id=? AND auth_version=2", f.contact.ID)
}

func TestDedicatedSessionUnbindWithdrawnRevocation(t *testing.T) {
	for _, cause := range []string{"membership", "identity", "role", "suspend", "last enrollment"} {
		t.Run(cause, func(t *testing.T) {
			f := newWithdrawnFamily(t)
			db, uid := f.h.DB, f.contact.UserID
			ctx := f.request(f.login("parent", f.oid).Token)
			pc, err := f.portal.ResolveUnbindContext(ctx, uid, f.kg.ID, f.left.ID)
			require.NoError(t, err)
			switch cause {
			case "membership":
				require.NoError(t, db.Model(f.contact).Update("auth_version", 2).Error)
			case "identity":
				require.NoError(t, db.Model(&domain.UserIdentity{}).Where("user_id=?", uid).Update("open_id", uniqueOpenID("replaced")).Error)
			case "role":
				require.NoError(t, db.Where("user_id=? AND role='parent'", uid).Delete(&domain.UserRole{}).Error)
			case "suspend":
				f.act("suspend", "parent", "")
				f.act("resume", "parent", "")
			case "last enrollment":
				require.NoError(t, db.Model(&domain.Student{}).Where("kindergarten_id=? AND status=1", f.kg.ID).Update("status", 3).Error)
			}
			require.ErrorIs(t, f.portal.UnbindStudent(ctx, pc, f.left.ID), service.ErrTokenRevoked)
			assertRowCount(t, f.h, &domain.StudentParent{}, 1, "student_id=? AND user_id=?", f.left.ID, uid)
		})
	}
}

func TestDedicatedSessionWithdrawnOnlyCannotLogin(t *testing.T) {
	f := newWithdrawnFamily(t)
	require.NoError(t, f.h.DB.Model(&domain.Student{}).Where("kindergarten_id=? AND status=1", f.kg.ID).Update("status", 3).Error)
	login := f.h.PostJSON(t, "/api/v1/auth/login/wechat", f.credentials("parent", f.oid))
	require.Equal(t, 409, login.Status)
	require.NotContains(t, string(login.Body), f.left.Name)
}

func TestDedicatedWriteWithdrawnUnbindScope(t *testing.T) {
	t.Run("other writes still require the selected child to be enrolled", func(t *testing.T) {
		f := newWithdrawnFamily(t)
		ctx := f.request(f.login("parent", f.oid).Token)
		_, err := f.portal.ResolveUnbindContext(ctx, f.contact.UserID, f.kg.ID, f.left.ID)
		require.NoError(t, err)
		err = f.h.DB.WithContext(ctx).Exec("UPDATE users SET nickname='blocked' WHERE id=?", f.contact.UserID).Error
		require.ErrorIs(t, err, service.ErrTokenRevoked)
		require.ErrorIs(t, service.DedicatedWriteDenial(ctx), service.ErrTokenRevoked)
	})
	t.Run("class changed after resolution", func(t *testing.T) {
		f := newWithdrawnFamily(t)
		ctx := f.request(f.login("parent", f.oid).Token)
		pc, err := f.portal.ResolveUnbindContext(ctx, f.contact.UserID, f.kg.ID, f.left.ID)
		require.NoError(t, err)
		var sibling domain.Student
		require.NoError(t, f.h.DB.Where("kindergarten_id=? AND status=1", f.kg.ID).First(&sibling).Error)
		require.NoError(t, f.h.DB.Model(f.left).Update("class_id", sibling.ClassID).Error)
		require.ErrorIs(t, f.portal.UnbindStudent(ctx, pc, f.left.ID), service.ErrParentNotFound)
		assertRowCount(t, f.h, &domain.StudentParent{}, 1, "student_id=? AND user_id=?", f.left.ID, f.contact.UserID)
	})
	t.Run("album only grant", func(t *testing.T) {
		f := newWithdrawnFamily(t)
		require.NoError(t, f.h.DB.Model(&domain.Student{}).Where("kindergarten_id=? AND status=1", f.kg.ID).
			Updates(map[string]any{"status": 2, "status_changed_at": time.Now().Add(-time.Hour)}).Error)
		token := f.login("parent", f.oid).Token
		path := "/api/v1/parent/students/" + strconv.FormatUint(f.left.ID, 10)
		require.Equal(t, 403, f.h.Do(t, "DELETE", path, token, nil).Status)
		assertRowCount(t, f.h, &domain.StudentParent{}, 1, "student_id=? AND user_id=?", f.left.ID, f.contact.UserID)
	})
}
