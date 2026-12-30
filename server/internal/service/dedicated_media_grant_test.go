package service

import (
	"context"
	"database/sql"
	"testing"
	"time"

	"github.com/go-sql-driver/mysql"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

// Model the transaction that registers a file after object storage has
// returned. An earlier read is allowed to have established a snapshot.
// The final authorization decision must see changes already committed.
func TestDedicatedMediaAdminCurrentGrant(t *testing.T) {
	for _, tc := range []struct {
		name string
		want error
	}{
		{"unchanged", nil},
		{"legacy-super-admin", nil},
		{"unscoped-legacy-marker", ErrMediaForbidden},
		{"permission-removed", ErrMediaForbidden},
		{"assignment-removed", ErrMediaForbidden},
		{"role-removed", ErrTokenRevoked},
		{"role-retired", ErrMediaForbidden},
	} {
		t.Run(tc.name, func(t *testing.T) {
			_, db := newAuthzTestService(t)
			ctx := context.Background()
			kg, uid := testAuthzKG, testAuthzUser
			var school domain.Kindergarten
			require.NoError(t, db.First(&school, kg).Error)
			original := school.AppChannel
			require.NoError(t, db.Model(&school).Update("app_channel", domain.AppChannelDedicated).Error)
			t.Cleanup(func() {
				require.NoError(t, db.Model(&school).Update("app_channel", original).Error)
			})
			switch tc.name {
			case "legacy-super-admin":
				uid = testAuthzSuperID
			case "unscoped-legacy-marker":
				// A separate historical row without a garden cannot confer school rights.
				uid = testAuthzNoneID
				require.NoError(t, db.Create(&domain.UserRole{
					UserID: uid, Role: "admin", AdminRole: "super_admin",
				}).Error)
			default:
				require.NoError(t, db.Create(&domain.UserRole{
					UserID: uid, KindergartenID: &kg, Role: "admin", AdminRole: "admin",
				}).Error)
			}

			tx := db.Begin(&sql.TxOptions{Isolation: sql.LevelRepeatableRead})
			require.NoError(t, tx.Error)
			defer func() { require.NoError(t, tx.Rollback().Error) }()
			var count int64
			require.NoError(t, tx.Model(&domain.UserRole{}).
				Where("kindergarten_id=? AND user_id=? AND role='admin'", kg, uid).Count(&count).Error)
			require.EqualValues(t, 1, count)
			switch tc.name {
			case "permission-removed":
				require.NoError(t, repository.NewAdminRepo(db).ReplaceRolePermissionLinks(ctx, testAuthzRoleID, nil))
			case "assignment-removed":
				oneMediaGrantChange(t, db.Where("user_id=? AND kindergarten_id=?", uid, kg).Delete(&domain.UserAdminRole{}))
			case "role-removed":
				oneMediaGrantChange(t, db.Where("user_id=? AND kindergarten_id=? AND role='admin'", uid, kg).Delete(&domain.UserRole{}))
			case "role-retired":
				oneMediaGrantChange(t, db.Delete(&domain.AdminRole{}, testAuthzRoleID))
			}
			reader := mediaRead{mediaScope: &mediaScope{
				admin: true, kg: kg, uid: uid, permission: "test-authz:view",
			}, tx: tx}
			require.ErrorIs(t, reader.lock(ctx), tc.want)
			if tc.name == "unchanged" {
				checkMediaGrantHeld(t, db)
			}
		})
	}
}

func oneMediaGrantChange(t *testing.T, result *gorm.DB) {
	t.Helper()
	require.NoError(t, result.Error)
	require.EqualValues(t, 1, result.RowsAffected)
}

// Probe each row from a separate transaction. A writer cannot replace the
// current grant while a caller is still using it to register or sign media.
func checkMediaGrantHeld(t *testing.T, db *gorm.DB) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for _, stmt := range []struct {
		query string
		id    uint64
	}{
		{"SELECT id FROM user_roles WHERE user_id=? AND role='admin'", testAuthzUser},
		{"SELECT id FROM user_admin_roles WHERE user_id=?", testAuthzUser},
		{"SELECT id FROM admin_roles WHERE id=?", testAuthzRoleID},
		{"SELECT id FROM admin_role_permissions WHERE role_id=?", testAuthzRoleID},
		{"SELECT id FROM admin_permissions WHERE id=?", testAuthzPermID},
	} {
		err := db.WithContext(ctx).Transaction(func(other *gorm.DB) error {
			var id uint64
			return other.Raw(stmt.query+" FOR UPDATE NOWAIT", stmt.id).Row().Scan(&id)
		})
		var busy *mysql.MySQLError
		require.ErrorAs(t, err, &busy, stmt.query)
		require.EqualValues(t, 3572, busy.Number, stmt.query)
	}
}
