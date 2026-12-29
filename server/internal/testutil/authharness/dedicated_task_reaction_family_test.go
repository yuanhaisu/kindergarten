package authharness_test

import (
	"fmt"
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/middleware"
	"kindergarten-server/internal/service"
)

// TC-DMP-0014, 0015. The selected sibling is not the only possible subject
// of a family reaction. It cannot stand in for a child with no task rights.
func TestDedicatedTaskReactionFamily(t *testing.T) {
	g, _ := newFamilyDirectory(t)
	h := g.h
	routes := h.Authenticated.Group("/parent/tasks", middleware.RequireDedicatedMiniapp, middleware.RequireConsent(businessConsent{h.Auth}))
	routes.POST("/responses/:response_id/reaction", h.Handler.ParentReactResponse)
	sibling := seedSupportChild(t, h, g.kg, g.parentID, "在读同胞")
	var responses []domain.TaskResponse
	require.NoError(t, h.DB.Where("task_id=?", g.task).Order("id ASC").Find(&responses).Error)
	require.Len(t, responses, 2)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.TaskResponseReaction{}, "kindergarten_id=?", g.kg.ID)
		h.HardDelete(t, &domain.OperationLog{}, "kindergarten_id=?", g.kg.ID)
	})
	claims, err := auth.ParseAccess(h.Secret, g.token)
	require.NoError(t, err)
	send := func(t *testing.T, token string, id uint64, value string, status int) {
		t.Helper()
		path := fmt.Sprintf("/api/v1/parent/tasks/responses/%d/reaction", id) + studentQuery(sibling.ID)
		expectBusiness(t, h.PostJSONWithToken(t, path, token, map[string]any{"reaction": value}), status, nil)
	}
	for _, r := range responses {
		send(t, g.token, r.ID, domain.TaskReactionReceived, 200)
	}
	// The login and selected sibling stay valid while the *covered* child's
	// class or guardian changes. A named task follows that child across classes.
	t.Run("transferred", func(t *testing.T) {
		defer func() {
			require.NoError(t, h.DB.Model(&domain.ParentTask{}).Where("id=?", g.task).Update("target_student_id", 0).Error)
			require.NoError(t, h.DB.Model(&domain.Student{}).Where("id=?", g.child.ID).Update("class_id", g.child.ClassID).Error)
		}()
		require.NoError(t, h.DB.Model(&domain.Student{}).Where("id=?", g.child.ID).Update("class_id", sibling.ClassID).Error)
		for _, r := range responses {
			send(t, g.token, r.ID, domain.TaskReactionThanks, 403)
		}
		require.NoError(t, h.DB.Model(&domain.ParentTask{}).Where("id=?", g.task).Update("target_student_id", g.child.ID).Error)
		for _, r := range responses {
			send(t, g.token, r.ID, domain.TaskReactionReceived, 200)
		}
	})
	t.Run("inactive class", func(t *testing.T) {
		defer func() {
			require.NoError(t, h.DB.Model(&domain.Class{}).Where("id=?", g.child.ClassID).Update("status", 1).Error)
		}()
		require.NoError(t, h.DB.Model(&domain.Class{}).Where("id=?", g.child.ClassID).Update("status", 0).Error)
		for _, r := range responses {
			send(t, g.token, r.ID, domain.TaskReactionThanks, 403)
		}
	})
	t.Run("guardian unbound", func(t *testing.T) {
		var link domain.StudentParent
		require.NoError(t, h.DB.Where("student_id=? AND user_id=?", g.child.ID, g.parentID).First(&link).Error)
		require.NoError(t, h.DB.Delete(&link).Error)
		defer func() {
			require.NoError(t, h.DB.Unscoped().Model(&link).Update("deleted_at", nil).Error)
		}()
		for _, r := range responses {
			send(t, g.token, r.ID, domain.TaskReactionThanks, 403)
		}
	})
	family := retainedFamily{dmpGarden: g.dmpGarden, child: g.child}
	family.graduate(t)
	send(t, g.token, responses[0].ID, domain.TaskReactionThanks, 401)
	var login service.LoginResult
	expectBusiness(t, h.PostJSON(t, "/api/v1/auth/login/wechat", g.credentials("parent", claims.OpenID)), 200, &login)
	require.False(t, login.AlbumReadOnly)
	require.Equal(t, g.parentID, login.User.ID)
	for i, name := range []string{"main", "supplement"} {
		t.Run(name, func(t *testing.T) {
			send(t, login.Token, responses[i].ID, domain.TaskReactionThanks, 403)
			assertRowCount(t, h, &domain.TaskResponseReaction{}, 1,
				"response_id=? AND user_id=? AND reaction=?", responses[i].ID, g.parentID, domain.TaskReactionReceived)
		})
	}
}
