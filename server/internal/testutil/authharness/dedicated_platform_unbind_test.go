package authharness_test

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/go-sql-driver/mysql"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
)

// A support action must serialize with media signing on the same garden even
// if a historical identity has no other row that implicitly locks that garden.
func TestDedicatedPlatformUnbindDuringAlbumRead(t *testing.T) {
	a := newRetainedAlbum(t)
	a.garden.cleanHistory()
	a.set(t, 2, 89*albumDay)
	r := a.login(t, true)
	a.read(t, r.Token, http.StatusOK)
	h, uid, kg := a.h, a.pc.UserID, a.garden.kg.ID
	var identity domain.UserIdentity
	require.NoError(t, h.DB.Where("user_id=? AND app_id=?", uid, a.garden.app("parent")).Take(&identity).Error)
	platform, err := auth.SignPlatformAccess(h.PlatformSecret, "test-platform", time.Hour)
	require.NoError(t, err)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.PlatformOperationLog{}, "target_type=? AND target_id=? AND action=?", "user_identity", identity.ID, "unbind_identity")
	})

	// Use a different connection, without a timing assumption or a slow
	// transaction. Both a missing row and a pool timeout must fail this test.
	contend := func() error {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		return h.DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			var current uint64
			err := tx.Raw("SELECT id FROM kindergartens WHERE id=? FOR UPDATE NOWAIT", kg).Row().Scan(&current)
			if err == nil && current != kg {
				return fmt.Errorf("wrong garden row")
			}
			return err
		})
	}
	require.NoError(t, contend())
	var attempts int
	var conflict error
	const hook = "test:platform_unbind_garden_lock"
	require.NoError(t, h.DB.Callback().Delete().Before("gorm:delete").Register(hook, func(tx *gorm.DB) {
		if tx.Statement.Table == "user_identities" {
			attempts++
			conflict = contend()
		}
	}))
	defer func() { require.NoError(t, h.DB.Callback().Delete().Remove(hook)) }()
	a.beforeSign = func() {
		path := fmt.Sprintf("/api/v1/platform/users/%d/identities/%d", uid, identity.ID)
		require.Equal(t, http.StatusOK, h.Do(t, http.MethodDelete, path, platform, nil).Status)
	}
	path := fmt.Sprintf("%s/%d?scope=all&student_id=%d", albumAPI, a.id, a.sid)
	res := h.Get(t, path, r.Token)
	require.Equal(t, http.StatusUnauthorized, res.Status)
	body := strings.ReplaceAll(string(res.Body), "%2F", "/")
	require.NotContains(t, body, "Signature=")
	require.NotContains(t, body, a.key)
	require.Equal(t, http.StatusUnauthorized, refreshRequest(t, h, r.RefreshToken).Status)
	a.beforeSign = nil
	a.read(t, r.Token, http.StatusUnauthorized)
	require.NoError(t, contend())
	require.Equal(t, 1, attempts)
	var lockError *mysql.MySQLError
	require.ErrorAs(t, conflict, &lockError)
	require.EqualValues(t, 3572, lockError.Number) // ER_LOCK_NOWAIT
}
