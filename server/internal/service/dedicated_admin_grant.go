package service

import (
	"slices"
	"strings"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
)

// lockDedicatedAdminGrant runs inside the caller's garden transaction.
// A consistent read may predate a committed role change. Lock current rows
// through the write or signature so the decision and its use cannot diverge.
// Without required codes this checks only the active admin membership.
func lockDedicatedAdminGrant(tx *gorm.DB, kg, uid uint64, required ...string) (bool, error) {
	lock := clause.Locking{Strength: "SHARE"}
	var roles []domain.UserRole
	if err := tx.Clauses(lock).Select("user_roles.id, user_roles.admin_role").
		Joins("JOIN users u ON u.id=user_roles.user_id AND u.deleted_at IS NULL").
		Where("user_roles.user_id=? AND user_roles.kindergarten_id=? AND user_roles.role='admin'", uid, kg).
		Limit(2).Find(&roles).Error; err != nil {
		return false, err
	}
	if len(roles) != 1 {
		return false, ErrTokenRevoked
	}
	if len(required) == 0 {
		return true, nil
	}
	var assignments []domain.UserAdminRole
	if err := tx.Clauses(lock).Where("user_id=? AND kindergarten_id=?", uid, kg).Limit(2).Find(&assignments).Error; err != nil {
		return false, err
	}
	// An assigned role always wins, including when it has no current permissions.
	if len(assignments) == 0 {
		return strings.TrimSpace(roles[0].AdminRole) == "super_admin", nil
	}
	if len(assignments) != 1 {
		return false, nil
	}

	var codes []string
	if err := tx.Raw(`SELECT p.code FROM admin_roles r
 JOIN admin_role_permissions rp ON rp.role_id=r.id AND rp.deleted_at IS NULL
 JOIN admin_permissions p ON p.id=rp.permission_id AND p.deleted_at IS NULL
 WHERE r.id=? AND r.kindergarten_id=? AND r.deleted_at IS NULL
 AND BINARY p.code IN ? FOR SHARE`,
		assignments[0].AdminRoleID, kg, append([]string{"*"}, required...)).Scan(&codes).Error; err != nil {
		return false, err
	}
	if hasWildcard(codes) {
		return true, nil
	}
	for _, code := range required {
		if !slices.Contains(codes, code) {
			return false, nil
		}
	}
	return true, nil
}
