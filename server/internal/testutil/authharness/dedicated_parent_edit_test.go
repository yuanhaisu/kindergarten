package authharness_test

import (
	"fmt"
	"net/http"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/app"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

type parentEditSnapshot struct {
	Nickname string
	Contact  *service.ContactState
	Children []struct {
		ID       uint64 `json:"student_id"`
		Relation string
		Primary  bool `json:"is_primary"`
	}
}

func (s parentEditSnapshot) form() gin.H {
	items := make([]gin.H, 0, len(s.Children))
	for _, c := range s.Children {
		items = append(items, gin.H{"student_id": c.ID, "relation": c.Relation, "is_primary": c.Primary})
	}
	return gin.H{"nickname": s.Nickname, "student_bindings": items}
}

func TestDedicatedParentEditRetainsConcurrentAddition(t *testing.T) {
	l := newHistoryLab(t)
	a, _ := l.bindPair(uniqueOpenID("edit-parent"))
	a.cleanHistory()
	h := l.h
	permissions := service.NewAdminAuthzService(repository.NewAdminRepo(h.DB), repository.NewUserRoleRepo(h.DB))
	engine, err := app.NewRouter(app.NewAppHandler(h.Handler), h.Enforcer, app.JWTSecret(h.Secret), app.PlatformJWTSecret(h.PlatformSecret), permissions, nil, nil, nil)
	require.NoError(t, err)
	web := &authharness.Harness{Engine: engine}
	editor := newBindingOperator(t, h, a.kg)
	operator := newBindingOperator(t, h, a.kg)
	path := fmt.Sprintf("/api/v1/admin/parents/%d", a.parentID)
	read := func() parentEditSnapshot {
		t.Helper()
		var s parentEditSnapshot
		expectBusiness(t, web.Get(t, path, editor.token), 200, &s)
		require.NotNil(t, s.Contact)
		require.True(t, s.Contact.Confirmed)
		return s
	}

	// The first operator is still looking at the original, single-child form.
	before := read()
	require.Len(t, before.Children, 1)
	peer := seedParentAccount(t, h, uniquePhone(), a.kg)
	child := seedSupportChild(t, h, a.kg, peer.ID, "added-while-editing")
	expectBusiness(t, web.PostJSONWithToken(t, path+"/student-bindings", operator.token, gin.H{
		"auth_version": before.Contact.AuthVersion, "class_id": child.ClassID,
		"student_id": child.ID, "relation": "father", "is_primary": false,
	}), 200, nil)
	after := read()
	require.Len(t, after.Children, 2)
	require.Greater(t, after.Contact.AuthVersion, before.Contact.AuthVersion)
	saved := l.unchanged(t,
		businessRows{"student_parents", "user_id=?", a.parentID},
		businessRows{"dedicated_contacts", "user_id=?", a.parentID},
		businessRows{"users", "id=?", a.parentID},
		businessRows{"operation_logs", "kindergarten_id=?", a.kg.ID},
	)
	legacy := before.form()
	legacy["nickname"] = "旧页面修改"
	requireHistoryConflict(t, web.PutJSONWithToken(t, path, editor.token, legacy))
	require.Equal(t, after, read())
	saved()

	// A versioned editor with the same stale view cannot overwrite the new
	// membership either. Only a fresh, intentional removal may succeed.
	stale := before.form()
	stale["nickname"] = "过期修改"
	stale["auth_version"] = before.Contact.AuthVersion
	requireHistoryConflict(t, web.PutJSONWithToken(t, path, editor.token, stale))
	require.Equal(t, after, read())
	saved()

	remove := before.form()
	remove["auth_version"] = after.Contact.AuthVersion
	expectBusiness(t, web.PutJSONWithToken(t, path, editor.token, remove), 200, nil)
	final := read()
	require.Equal(t, before.Children, final.Children)
	require.Equal(t, after.Contact.AuthVersion+1, final.Contact.AuthVersion)

	// A stale full form must never be able to grant access again, even
	// when a client substitutes the latest version and supplies a class.
	onlyManage := newBindingOperator(t, h, a.kg, "parent:manage")
	check := l.unchanged(t,
		businessRows{"student_parents", "user_id=?", a.parentID},
		businessRows{"dedicated_contacts", "user_id=?", a.parentID},
		businessRows{"users", "id=?", a.parentID},
		businessRows{"operation_logs", "kindergarten_id=?", a.kg.ID},
	)
	restore := after.form()
	for _, item := range restore["student_bindings"].([]gin.H) {
		if item["student_id"] == child.ID {
			item["class_id"] = child.ClassID
		}
	}
	for _, test := range []struct {
		name  string
		token string
		form  gin.H
	}{
		{"legacy-add", editor.token, after.form()},
		{"manage-only", onlyManage.token, after.form()},
		{"confirmed-add", editor.token, restore},
	} {
		t.Run(test.name, func(t *testing.T) {
			if test.name != "legacy-add" {
				test.form["auth_version"] = final.Contact.AuthVersion
			}
			requireHistoryConflict(t, web.PutJSONWithToken(t, path, test.token, test.form))
			require.Equal(t, final, read())
			check()
		})
	}

	// The last grant can be revoked after the router authorizes PUT but
	// before the service has locked the roster. Do not commit the edit.
	t.Run("permission-changed", func(t *testing.T) {
		applied := false
		gate := bindingHandoff{authz: permissions, afterRead: func() {
			require.False(t, applied)
			applied = true
			grants := repository.NewAdminRepo(h.DB)
			require.NoError(t, grants.ReplaceRolePermissionLinks(t.Context(), onlyManage.role, nil))
		}}
		changed, err := app.NewRouter(app.NewAppHandler(h.Handler), h.Enforcer, app.JWTSecret(h.Secret), app.PlatformJWTSecret(h.PlatformSecret), gate, nil, nil, nil)
		require.NoError(t, err)
		request := final.form()
		request["auth_version"] = final.Contact.AuthVersion
		request["student_bindings"].([]gin.H)[0]["is_primary"] = !final.Children[0].Primary
		admin := &authharness.Harness{Engine: changed}
		res := admin.PutJSONWithToken(t, path, onlyManage.token, request)
		require.True(t, applied)
		require.Equal(t, http.StatusForbidden, res.Status)
		require.Equal(t, final, read())
		check()
	})

	// Even a plain nickname edit must not survive withdrawal of the
	// operator's grant. The same form succeeds before the withdrawal.
	t.Run("echo-and-revoke", func(t *testing.T) {
		operator := newBindingOperator(t, h, a.kg)
		echo := final.form()
		updated := final
		updated.Nickname = "本园新昵称"
		echo["nickname"] = updated.Nickname
		expectBusiness(t, web.PutJSONWithToken(t, path, operator.token, echo), 200, nil)
		require.Equal(t, updated, read())
		echo["nickname"] = "撤权后修改"
		unchanged := l.unchanged(t,
			businessRows{"users", "id=?", a.parentID},
			businessRows{"operation_logs", "kindergarten_id=?", a.kg.ID},
		)
		gate := bindingHandoff{authz: permissions, afterRead: func() {
			require.NoError(t, h.DB.Model(&domain.UserRole{}).Where("user_id=? AND kindergarten_id=? AND role='admin'", operator.id, a.kg.ID).
				Update("admin_role", "").Error)
		}}
		router, err := app.NewRouter(app.NewAppHandler(h.Handler), h.Enforcer, app.JWTSecret(h.Secret), app.PlatformJWTSecret(h.PlatformSecret), gate, nil, nil, nil)
		require.NoError(t, err)
		admin := &authharness.Harness{Engine: router}
		res := admin.PutJSONWithToken(t, path, operator.token, echo)
		require.Equal(t, http.StatusForbidden, res.Status)
		require.Equal(t, updated, read())
		unchanged()
	})
}
