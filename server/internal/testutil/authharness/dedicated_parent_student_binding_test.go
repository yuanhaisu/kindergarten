package authharness_test

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/app"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/testutil/authharness"
)

type bindingPermissions []string

func (p *bindingPermissions) ResolveAdminCodes(_ context.Context, _, _ uint64) ([]string, bool, error) {
	return *p, false, nil
}

// TC-DMP-0003/0006/0013/0014. Both gardens and both roles use the same
// synthetic phone. Use the production admin router alongside the bound apps.
func TestDedicatedParentStudentBindingHTTP(t *testing.T) {
	l := newHistoryLab(t)
	h := l.h
	oid := uniqueOpenID("add-child")
	a, b := l.bindPair(oid)
	a.cleanHistory()
	peer := seedParentAccount(t, h, uniquePhone(), a.kg)
	child := seedSupportChild(t, h, a.kg, peer.ID, "second-child")
	parent := a.parentID
	kg := a.kg.ID
	token := adminSupportToken(t, h, kg)
	path := fmt.Sprintf("/api/v1/admin/parents/%d", parent)
	url := path + "/student-bindings"
	var perms bindingPermissions
	engine, err := app.NewRouter(app.NewAppHandler(h.Handler), h.Enforcer, app.JWTSecret(h.Secret), app.PlatformJWTSecret(h.PlatformSecret), &perms, nil, nil, nil)
	require.NoError(t, err)
	admin := &authharness.Harness{Engine: engine}

	// The existing child has a live consent. A former link to the second
	// child has a historical decision, which must never become live again.
	rev := a.shareState(a.parent.Token, a.child.ID, false)
	expectBusiness(t, h.PutJSONWithToken(t, historySettings, a.parent.Token, gin.H{
		"class_share": gin.H{"student_id": a.child.ID, "allowed": true, "revision": rev},
	}), 200, nil)
	rev = a.shareState(a.parent.Token, a.child.ID, true)
	former := domain.StudentParent{StudentID: child.ID, UserID: parent, Relation: domain.RelationOther}
	require.NoError(t, h.DB.Create(&former).Error)
	require.NoError(t, h.DB.Create(&domain.ClassShareDecision{KindergartenID: kg, StudentID: child.ID, UserID: parent, BindingID: former.ID, Allowed: true, Policy: "album-v1"}).Error)
	require.NoError(t, h.DB.Delete(&former).Error)
	before := a.parentRecord(parent, a.child.ID, businessTestPhone())
	require.True(t, before.Confirmed)
	request := func() gin.H {
		return gin.H{"auth_version": before.AuthVersion, "class_id": child.ClassID, "student_id": child.ID, "relation": "father", "is_primary": false}
	}
	send := func(body gin.H) *authharness.Response {
		return admin.PostJSONWithToken(t, url, token, body)
	}
	protected := l.unchanged(t,
		businessRows{"student_parents", "student_id=?", a.child.ID},
		businessRows{"student_parents", "user_id IN ?", []uint64{peer.ID, b.parentID}},
		businessRows{"dedicated_contacts", "user_id IN ?", []uint64{a.teacherID, b.teacherID, b.parentID}},
		businessRows{"users", "id=?", parent},
		businessRows{"class_share_decisions", "kindergarten_id=?", kg},
	)
	unchanged := l.unchanged(t,
		businessRows{"student_parents", "user_id=?", parent},
		businessRows{"dedicated_contacts", "user_id=?", parent},
		businessRows{"operation_logs", "kindergarten_id=?", kg},
	)
	for _, code := range []string{"parent:manage", "student:view"} {
		perms = bindingPermissions{code}
		require.Equal(t, http.StatusForbidden, send(request()).Status, code)
	}
	perms = bindingPermissions{"parent:manage", "student:view"}
	expectBusiness(t, admin.PostJSONWithToken(t, url, adminSupportToken(t, h, b.kg.ID), request()), 404, nil)
	teacherPath := fmt.Sprintf("/api/v1/admin/parents/%d/student-bindings", a.teacherID)
	expectBusiness(t, admin.PostJSONWithToken(t, teacherPath, token, request()), 404, nil)
	for key, disabled := range map[string]string{"status": domain.KindergartenStatusSuspended, "app_channel": domain.AppChannelShared} {
		require.NoError(t, h.DB.Model(a.kg).UpdateColumn(key, disabled).Error)
		expectBusiness(t, send(request()), 404, nil)
		restore := map[string]string{"status": domain.KindergartenStatusActive, "app_channel": domain.AppChannelDedicated}
		require.NoError(t, h.DB.Model(a.kg).UpdateColumn(key, restore[key]).Error)
	}
	mixed := domain.UserRole{UserID: parent, KindergartenID: &kg, Role: "teacher"}
	require.NoError(t, h.DB.Create(&mixed).Error)
	requireHistoryConflict(t, send(request()))
	h.HardDelete(t, &domain.UserRole{}, "id=?", mixed.ID)
	missing := request()
	delete(missing, "is_primary")
	expectBusiness(t, send(missing), 422, nil)
	duplicate := fmt.Sprintf(`{"student_id":%d,"class_id":%d,"relation":"father","is_primary":true,"is_primary":false,"auth_version":%d}`, child.ID, child.ClassID, before.AuthVersion)
	expectBusiness(t, admin.Do(t, http.MethodPost, url, token, []byte(duplicate)), 422, nil)
	invalid := gin.H{"phone": businessTestPhone(), "nickname": "rename", "student_bindings": []gin.H{}, "is_primary": nil, "relation": "uncle", "auth_version": nil, "student_id": 0, "class_id": 0}
	for field, value := range invalid {
		body := request()
		body[field] = value
		require.Equal(t, 422, send(body).Status, field)
	}
	for _, change := range []gin.H{
		{"auth_version": before.AuthVersion + 1},
		{"student_id": a.child.ID, "class_id": a.child.ClassID},
		{"student_id": b.child.ID, "class_id": b.child.ClassID},
		{"class_id": a.child.ClassID},
	} {
		body := request()
		for key, value := range change {
			body[key] = value
		}
		requireHistoryConflict(t, send(body), businessTestPhone(), b.child.Name)
	}
	for _, state := range []struct {
		table, where, column string
		id                   uint64
		off, on              any
	}{
		{"dedicated_contacts", "user_id=?", "confirmed", parent, false, true},
		{"parent_profiles", "user_id=?", "status", parent, 2, 1},
		{"students", "id=?", "status", child.ID, 2, 1},
		{"classes", "id=?", "status", child.ClassID, 2, 1},
	} {
		row := h.DB.Table(state.table).Where(state.where, state.id)
		require.NoError(t, row.UpdateColumn(state.column, state.off).Error)
		requireHistoryConflict(t, send(request()))
		require.NoError(t, row.UpdateColumn(state.column, state.on).Error)
	}
	t.Run("audit_failure_rolls_back", func(t *testing.T) {
		const hook = "test:fail_parent_binding_audit"
		require.NoError(t, h.DB.Callback().Create().Before("gorm:create").Register(hook, func(tx *gorm.DB) {
			if row, ok := tx.Statement.Dest.(*domain.OperationLog); ok && row.KindergartenID == kg {
				_ = tx.AddError(errors.New("synthetic audit failure"))
			}
		}))
		t.Cleanup(func() { require.NoError(t, h.DB.Callback().Create().Remove(hook)) })
		expectBusiness(t, send(request()), 500, nil)
	})
	unchanged()
	a.checkChildren(t, a.child.ID)

	start, results := make(chan struct{}), make(chan int, 2)
	for range 2 {
		go func() {
			<-start
			results <- send(request()).Status
		}()
	}
	close(start)
	require.ElementsMatch(t, []int{200, 409}, []int{<-results, <-results})
	retry := request()
	retry["auth_version"] = before.AuthVersion + 1
	requireHistoryConflict(t, send(retry))
	protected()
	assertRowCount(t, h, &domain.OperationLog{}, 1, "kindergarten_id=? AND module='parents' AND user_id=990001 AND target_id=?", kg, parent)

	perms = bindingPermissions{"parent:view", "parent:manage"}
	var detail struct {
		Contact struct {
			AuthVersion uint64 `json:"auth_version"`
			Confirmed   bool
		}
		Children []struct {
			StudentID uint64 `json:"student_id"`
			Relation  string
			IsPrimary bool `json:"is_primary"`
		}
	}
	expectBusiness(t, admin.Get(t, path, token), 200, &detail)
	require.True(t, detail.Contact.Confirmed)
	require.Equal(t, before.AuthVersion+1, detail.Contact.AuthVersion)
	require.Len(t, detail.Children, 2)
	var ids []uint64
	for _, row := range detail.Children {
		ids = append(ids, row.StudentID)
		if row.StudentID == child.ID {
			require.Equal(t, "father", row.Relation)
			require.False(t, row.IsPrimary)
		}
	}
	require.ElementsMatch(t, []uint64{a.child.ID, child.ID}, ids)
	expectBusiness(t, h.Get(t, childrenPath, a.parent.Token), 401, nil)
	b.checkChildren(t, b.child.ID)
	a.parent = a.login("parent", oid)
	a.checkChildren(t, a.child.ID, child.ID)
	// A dedicated family with two children must choose one before opening settings.
	expectBusiness(t, h.Get(t, historySettings, a.parent.Token), 422, nil)
	var settings struct {
		ClassShare []struct {
			StudentID          uint64 `json:"student_id"`
			Allowed, Effective bool
			Revision           string
		} `json:"class_share"`
	}
	expectBusiness(t, h.Get(t, historySettings+studentQuery(child.ID), a.parent.Token), 200, &settings)
	require.Len(t, settings.ClassShare, 2)
	ids = nil
	for _, row := range settings.ClassShare {
		ids = append(ids, row.StudentID)
		require.Equal(t, row.StudentID == a.child.ID, row.Allowed)
		require.Equal(t, row.StudentID == a.child.ID, row.Effective)
		if row.StudentID == a.child.ID {
			require.Equal(t, rev, row.Revision)
		} else {
			require.NotContains(t, row.Revision, fmt.Sprintf(":%d:", former.ID))
		}
	}
	require.ElementsMatch(t, []uint64{a.child.ID, child.ID}, ids)
}
