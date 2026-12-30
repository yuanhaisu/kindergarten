package service

import (
	"context"
	"database/sql"
	"testing"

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
			if tc.name == "legacy-super-admin" {
				uid = testAuthzSuperID
			} else {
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
		})
	}
}

func oneMediaGrantChange(t *testing.T, result *gorm.DB) {
	t.Helper()
	require.NoError(t, result.Error)
	require.EqualValues(t, 1, result.RowsAffected)
}
