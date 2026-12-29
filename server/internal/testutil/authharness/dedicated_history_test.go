package authharness_test

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

type historyPermissions struct{}

func (historyPermissions) ResolveAdminCodes(_ context.Context, _, _ uint64) ([]string, bool, error) {
	return []string{"parent:view", "parent:manage", "teacher:manage"}, false, nil
}

func newHistoryLab(t *testing.T) *businessLab {
	t.Helper()
	l := newBusinessLab(t)
	h := l.h
	admin := h.Authenticated.Group("/admin/parents", middleware.RequirePermission(historyPermissions{}))
	admin.POST("", h.Handler.CreateParent)
	admin.GET("/:id", h.Handler.GetParent)
	admin.POST("/:id/contact/confirm", h.Handler.AdminConfirmParentContact)
	admin.PUT("/:id/status", h.Handler.UpdateParentStatus)
	h.Authenticated.DELETE("/admin/teachers/:id", middleware.RequirePermission(historyPermissions{}), h.Handler.DeleteTeacher)
	consent := middleware.RequireConsent(businessConsent{h.Auth})
	h.Authenticated.GET("/parent/settings", consent, h.Handler.ParentGetSettings)
	h.Authenticated.PUT("/parent/settings", consent, h.Handler.ParentUpdateSettings)
	return l
}

func (g *dmpGarden) parentRecord(uid, child uint64, phone string) service.ContactState {
	t := g.t
	t.Helper()
	var row struct {
		ID       uint64
		Phone    string
		Contact  *service.ContactState
		Children []struct {
			StudentID uint64 `json:"student_id"`
		}
	}
	path := fmt.Sprintf("/api/v1/admin/parents/%d", uid)
	expectBusiness(t, g.h.Get(t, path, adminSupportToken(t, g.h, g.kg.ID)), 200, &row)
	require.Equal(t, uid, row.ID)
	require.True(t, row.Phone == phone, "unexpected roster phone")
	require.Len(t, row.Children, 1)
	require.Equal(t, child, row.Children[0].StudentID)
	require.NotNil(t, row.Contact)
	return *row.Contact
}

func (g *dmpGarden) reviewParent(uid uint64, phone string, revision uint64) *authharness.Response {
	g.t.Helper()
	path := fmt.Sprintf("/api/v1/admin/parents/%d/contact/confirm", uid)
	return g.h.PostJSONWithToken(g.t, path, adminSupportToken(g.t, g.h, g.kg.ID),
		gin.H{"phone": phone, "auth_version": revision, "reason": "records_checked"})
}

func requireHistoryConflict(t *testing.T, r *authharness.Response, hidden ...string) {
	t.Helper()
	expectBusiness(t, r, 409, nil)
	require.Equal(t, 40900, r.EnvelopeCode(t))
	for _, value := range hidden {
		require.False(t, strings.Contains(string(r.Body), value), "conflict disclosed a candidate")
	}
}

func (g *dmpGarden) cleanHistory() {
	t, h, kg := g.t, g.h, g.kg.ID
	t.Cleanup(func() {
		h.HardDelete(t, &domain.ClassShareDecision{}, "kindergarten_id=?", kg)
		require.NoError(t, h.DB.Exec("DELETE FROM dedicated_contact_history WHERE kindergarten_id=?", kg).Error)
		require.NoError(t, h.DB.Exec("DELETE FROM dedicated_member_revisions WHERE kindergarten_id=?", kg).Error)
		h.HardDelete(t, &domain.DedicatedContact{}, "kindergarten_id=?", kg)
	})
}

// TC-DMP-0011. A confirmed contact can coexist with a legacy roster whose
// global phone is formatted differently. Resolve the legacy record in place.
func TestDedicatedHistoryAmbiguousParent(t *testing.T) {
	for i, name := range []string{"first", "second"} {
		t.Run(name, func(t *testing.T) {
			l := newHistoryLab(t)
			h := l.h
			phone, oid := uniquePhone(), uniqueOpenID("claim")
			a, b := l.enroll(phone, oid), l.enroll(phone, oid)
			if i == 1 {
				a, b = b, a
			}
			legacy := seedParentAccount(t, h, "+86 "+phone[:3]+"-"+phone[3:7]+"-"+phone[7:], a.kg)
			child := seedSupportChild(t, h, a.kg, legacy.ID, "legacy-child")
			a.cleanHistory()
			pending := a.parent
			stable := l.checkSideEffects(t,
				businessRows{"student_parents", "user_id IN ?", []uint64{a.parentID, legacy.ID}},
				businessRows{"user_identities", "app_id=?", a.app("parent")},
				businessRows{"miniapp_bindings", "kindergarten_id=?", a.kg.ID},
				businessRows{"dedicated_contacts", "kindergarten_id=?", a.kg.ID},
				businessRows{"operation_logs", "kindergarten_id=?", a.kg.ID},
			)
			requireHistoryConflict(t, a.claimPhone(pending.Token, phone), phone, legacy.Phone, legacy.Nickname, child.Name, a.child.Name)
			stable(1)
			expectBusiness(t, h.Get(t, childrenPath, pending.Token), 403, nil)
			var other service.ParentBindPhoneResult
			expectBusiness(t, b.claimPhone(b.parent.Token, phone), 200, &other)
			b.parent = other.LoginResult
			b.checkSession(t, b.parent, "parent", b.parentID)
			b.checkChildren(t, b.child.ID)

			before := a.parentRecord(legacy.ID, child.ID, "")
			require.False(t, before.Confirmed)
			requireHistoryConflict(t, a.reviewParent(legacy.ID, phone, before.AuthVersion), phone)
			alternate := uniquePhone()
			expectBusiness(t, a.reviewParent(legacy.ID, alternate, before.AuthVersion), 200, nil)
			require.True(t, a.parentRecord(legacy.ID, child.ID, alternate).Confirmed)
			var bound service.ParentBindPhoneResult
			expectBusiness(t, a.claimPhone(pending.Token, phone), 200, &bound)
			a.parent = bound.LoginResult
			a.checkSession(t, a.parent, "parent", a.parentID)
			a.checkChildren(t, a.child.ID)
			a.assertAudit(a.parentID, "bind_parent_phone", 1, phone, oid)
			b.checkChildren(t, b.child.ID)
		})
	}
}

const historySettings = "/api/v1/parent/settings"

// Exercise the same per-child settings that the parent can read and change.
func (g *dmpGarden) shareState(token string, child uint64, allowed bool) string {
	t := g.t
	t.Helper()
	var settings struct {
		ClassShare []struct {
			StudentID          uint64 `json:"student_id"`
			Allowed, Effective bool
			Revision           string
		} `json:"class_share"`
	}
	expectBusiness(t, g.h.Get(t, historySettings, token), 200, &settings)
	require.Len(t, settings.ClassShare, 1)
	row := settings.ClassShare[0]
	require.Equal(t, child, row.StudentID)
	require.Equal(t, allowed, row.Allowed)
	require.Equal(t, allowed, row.Effective)
	require.NotEmpty(t, row.Revision)
	return row.Revision
}

func (g *businessGarden) enrollReplacement(phone string) (uint64, uint64) {
	t, h := g.t, g.h
	t.Helper()
	child := &domain.Student{KindergartenID: g.kg.ID, ClassID: g.child.ClassID, Name: "replacement-child", Birthday: g.child.Birthday, EnrollDate: g.child.EnrollDate, Status: 1}
	require.NoError(t, h.DB.Create(child).Error)
	t.Cleanup(func() { h.HardDelete(t, child, "id=?", child.ID) })
	var created struct{ ID uint64 }
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/admin/parents", adminSupportToken(t, h, g.kg.ID), gin.H{
		"phone": phone, "nickname": "replacement", "real_name": "replacement",
		"student_bindings": []gin.H{{"student_id": child.ID, "relation": "mother", "is_primary": true}},
	}), 201, &created)
	uid := created.ID
	require.NotZero(t, uid)
	require.NotEqual(t, g.parentID, uid)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.StudentParent{}, "user_id=?", uid)
		h.HardDelete(t, &domain.ParentProfile{}, "user_id=?", uid)
		h.HardDelete(t, &domain.UserRole{}, "user_id=?", uid)
		h.HardDelete(t, &domain.UserIdentity{}, "user_id=?", uid)
		h.HardDelete(t, &domain.DedicatedContact{}, "user_id=?", uid)
		h.HardDelete(t, &domain.User{}, "id=?", uid)
	})
	return uid, child.ID
}

func (g *dmpGarden) bindAfterReview(pending *service.LoginResult, uid, child uint64, phone, oid string) *service.LoginResult {
	t, h := g.t, g.h
	t.Helper()
	current := g.parentRecord(uid, child, phone)
	require.False(t, current.Confirmed)
	require.Positive(t, current.AuthVersion)
	requireHistoryConflict(t, g.reviewParent(uid, phone, current.AuthVersion-1), phone)
	requireHistoryConflict(t, g.claimPhone(pending.Token, phone), phone, oid)
	expectBusiness(t, g.reviewParent(uid, phone, current.AuthVersion), 200, nil)
	requireHistoryConflict(t, g.reviewParent(uid, phone, current.AuthVersion), phone)
	after := g.parentRecord(uid, child, phone)
	require.True(t, after.Confirmed)
	require.Greater(t, after.AuthVersion, current.AuthVersion)
	pending = g.login("parent", oid)
	require.Empty(t, pending.User.Roles)
	require.True(t, pending.ConsentRequired)
	var bound service.ParentBindPhoneResult
	expectBusiness(t, g.claimPhone(pending.Token, phone), 200, &bound)
	require.Equal(t, uid, bound.User.ID)
	require.True(t, bound.ConsentRequired)
	denied := h.Get(t, childrenPath, bound.Token)
	expectBusiness(t, denied, 403, nil)
	require.Equal(t, middleware.ConsentRequiredCode, denied.EnvelopeCode(t))
	expectBusiness(t, h.PostJSONWithToken(t, "/api/v1/common/consent", bound.Token, gin.H{"policy_version": service.CurrentPrivacyPolicyVersion}), 200, nil)
	login := g.login("parent", oid)
	require.Equal(t, uid, login.User.ID)
	require.False(t, login.ConsentRequired)
	g.shareState(login.Token, child, false)
	return login
}

// TC-DMP-0011. Keep both guardians on the same timeline. The original
// identity can no longer confer consent, even when the first guardian
// signs in with the same WeChat account again.
func TestDedicatedHistoryParentNumberRecycled(t *testing.T) {
	for i, name := range []string{"first", "second"} {
		t.Run(name, func(t *testing.T) {
			l := newHistoryLab(t)
			h := l.h
			oldOID, newOID := uniqueOpenID("existing"), uniqueOpenID("replacement")
			phone, alternate := businessTestPhone(), uniquePhone()
			a, b := l.bindPair(oldOID)
			if i == 1 {
				a, b = b, a
			}
			a.cleanHistory()
			old := a.parent
			spare := a.login("parent", oldOID)
			revision := a.shareState(old.Token, a.child.ID, false)
			expectBusiness(t, h.PutJSONWithToken(t, historySettings, old.Token, gin.H{
				"class_share": gin.H{"student_id": a.child.ID, "allowed": true, "revision": revision},
			}), 200, nil)
			a.shareState(old.Token, a.child.ID, true)
			a.checkChildren(t, a.child.ID)

			admin := adminSupportToken(t, h, a.kg.ID)
			path := fmt.Sprintf("/api/v1/admin/parents/%d", a.parentID)
			incoming := a.pending("parent", newOID)
			requireHistoryConflict(t, a.claimPhone(incoming.Token, phone), phone, oldOID, a.child.Name)
			correct := func() *authharness.Response {
				return h.PutJSONWithToken(t, path+"/phone", admin, gin.H{"phone": alternate})
			}
			requireHistoryConflict(t, correct(), phone, alternate)
			a.shareState(old.Token, a.child.ID, true)
			var support supportViewJSON
			expectBusiness(t, h.Get(t, path+"/support", admin), 200, &support)
			require.Len(t, support.Identities, 1)
			unlink := fmt.Sprintf("%s/identities/%d", path, support.Identities[0].ID)
			expectBusiness(t, h.Do(t, "DELETE", unlink, admin, nil), 200, nil)
			expectBusiness(t, h.Get(t, childrenPath, old.Token), 401, nil)
			expectBusiness(t, refreshRequest(t, h, old.RefreshToken), 401, nil)
			requireHistoryConflict(t, a.claimPhone(incoming.Token, phone), phone, oldOID, a.child.Name)
			expectBusiness(t, correct(), 200, nil)
			require.False(t, a.parentRecord(a.parentID, a.child.ID, alternate).Confirmed)
			b.renew(t)

			uid, child := a.enrollReplacement(phone)
			replacement := a.bindAfterReview(incoming, uid, child, phone, newOID)
			next := &businessGarden{dmpGarden: a.dmpGarden, parent: replacement}
			next.checkChildren(t, child)
			expectBusiness(t, h.Get(t, childrenPath+studentQuery(a.child.ID), replacement.Token), 403, nil)
			a.assertAudit(uid, "bind_parent_phone", 1, phone, newOID)
			returning := a.pending("parent", oldOID)
			a.parent = a.bindAfterReview(returning, a.parentID, a.child.ID, alternate, oldOID)
			a.checkChildren(t, a.child.ID)
			expectBusiness(t, h.Get(t, childrenPath+studentQuery(child), a.parent.Token), 403, nil)
			a.assertAudit(a.parentID, "bind_parent_phone", 2, phone, alternate, oldOID)
			expectBusiness(t, h.Get(t, childrenPath, spare.Token), 401, nil)
			expectBusiness(t, refreshRequest(t, h, spare.RefreshToken), 401, nil)
			next.checkChildren(t, child)
			a.checkClassStudent(t, 1)
			b.renew(t)
		})
	}
}

// TC-DMP-0013. A previously reviewed parent also appears as a teacher
// in an imported roster. Both claims must freeze, including across gardens.
func TestDedicatedHistoryMixedRolesPreserveAudit(t *testing.T) {
	for i, name := range []string{"first", "second"} {
		t.Run(name, func(t *testing.T) {
			l := newHistoryLab(t)
			h := l.h
			a, b := l.bindPair(uniqueOpenID("control"))
			if i == 1 {
				a, b = b, a
			}
			phone := uniquePhone()
			old := seedParentAccount(t, h, phone, a.kg)
			child := seedSupportChild(t, h, a.kg, old.ID, "prior-child")
			a.cleanHistory()
			prior := a.parentRecord(old.ID, child.ID, "")
			expectBusiness(t, a.reviewParent(old.ID, phone, prior.AuthVersion), 200, nil)
			reviewed := a.parentRecord(old.ID, child.ID, phone)
			require.True(t, reviewed.Confirmed)
			var audit domain.OperationLog
			require.NoError(t, h.DB.Where("kindergarten_id=? AND target_id=? AND action='confirm_contact'", a.kg.ID, old.ID).First(&audit).Error)
			require.Contains(t, audit.Detail, "records_checked")
			require.False(t, strings.Contains(audit.Detail, phone))

			// Synthesize the inconsistent import only. Recovery below must
			// go through the two garden administrators' real HTTP routes.
			require.NoError(t, h.DB.Create(&domain.UserRole{UserID: old.ID, KindergartenID: &b.kg.ID, Role: "teacher"}).Error)
			b.member(old.ID, "teacher", phone)
			b.cleanHistory()
			invite := b.dmpGarden.invite(old.ID)
			oid := uniqueOpenID("mixed")
			parent, teacher := a.pending("parent", oid), b.pending("teacher", oid)
			claimTeacher := func() *authharness.Response {
				return h.PostJSONWithToken(t, inviteBindPath, teacher.Token, gin.H{"invite_code": invite.Token})
			}
			path := fmt.Sprintf("/api/v1/admin/teachers/%d", old.ID)
			remove := func(g *businessGarden) *authharness.Response {
				return h.Do(t, "DELETE", path, adminSupportToken(t, h, g.kg.ID), nil)
			}
			kgIDs := []uint64{a.kg.ID, b.kg.ID}
			stable := l.checkSideEffects(t,
				businessRows{"users", "id=?", old.ID},
				businessRows{"user_roles", "user_id=?", old.ID},
				businessRows{"student_parents", "user_id=?", old.ID},
				businessRows{"parent_profiles", "user_id=?", old.ID},
				businessRows{"teacher_profiles", "user_id=?", old.ID},
				businessRows{"teacher_invitations", "id=?", invite.ID},
				businessRows{"dedicated_contacts", "user_id=?", old.ID},
				businessRows{"user_identities", "user_id IN ?", []uint64{old.ID, parent.User.ID, teacher.User.ID}},
				businessRows{"miniapp_bindings", "kindergarten_id IN ?", kgIDs},
				businessRows{"operation_logs", "kindergarten_id IN ?", kgIDs},
			)
			requireHistoryConflict(t, a.claimPhone(parent.Token, phone), phone, old.Nickname, child.Name, oid)
			requireHistoryConflict(t, claimTeacher(), invite.Token, phone, old.Nickname, child.Name, oid)
			expectBusiness(t, remove(a), 404, nil)
			stable(1)
			expectBusiness(t, h.Get(t, childrenPath, parent.Token), 403, nil)
			expectBusiness(t, h.Get(t, b.classStudentPath(), teacher.Token), 403, nil)
			a.assertAudit(old.ID, "bind_parent_phone", 0)
			b.assertAudit(old.ID, "bind_invite", 0)
			a.renew(t)
			b.renew(t)

			// Reset the parent's confirmation. A fresh version alone cannot
			// resolve the disputed staff role held by the other garden.
			statusPath := fmt.Sprintf("/api/v1/admin/parents/%d/status", old.ID)
			for _, status := range []int{2, 1} {
				expectBusiness(t, h.PutJSONWithToken(t, statusPath, adminSupportToken(t, h, a.kg.ID), gin.H{"status": status}), 200, nil)
			}
			current := a.parentRecord(old.ID, child.ID, phone)
			require.Greater(t, current.AuthVersion, reviewed.AuthVersion)
			require.False(t, current.Confirmed)
			requireHistoryConflict(t, a.reviewParent(old.ID, phone, current.AuthVersion), phone)
			expectBusiness(t, remove(b), 200, nil)
			denied := claimTeacher()
			expectBusiness(t, denied, 400, nil)
			require.Equal(t, 40020, denied.EnvelopeCode(t))
			confirmed := a.bindAfterReview(parent, old.ID, child.ID, phone, oid)
			restored := &businessGarden{dmpGarden: a.dmpGarden, parent: confirmed}
			restored.checkChildren(t, child.ID)
			expectBusiness(t, h.Get(t, childrenPath+studentQuery(a.child.ID), confirmed.Token), 403, nil)
			a.assertAudit(old.ID, "bind_parent_phone", 1, phone, oid)
			b.assertAudit(old.ID, "bind_invite", 0)
			var preserved domain.OperationLog
			require.NoError(t, h.DB.First(&preserved, audit.ID).Error)
			require.Equal(t, audit, preserved)
			assertRowCount(t, h, &domain.OperationLog{}, 2, "kindergarten_id=? AND target_id=? AND action='confirm_contact'", a.kg.ID, old.ID)
			assertRowCount(t, h, &domain.OperationLog{}, 1, "kindergarten_id=? AND target_id=? AND module='teachers' AND action='delete'", b.kg.ID, old.ID)
			a.renew(t)
			b.renew(t)
		})
	}
}
