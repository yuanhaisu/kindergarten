package repository

import (
	"context"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
)

// MessageGuardianJoins 从 students s 取当前可收站内消息的监护关系 sp 和园所 nk。
// 调用方限定业务园所、目标班级或幼儿。专属园按 assignmentContact 核对账号、
// 档案和预录授权，允许同角色跨园。未绑定微信的已核实预录也可以收站内消息。
const MessageGuardianJoins = `INNER JOIN kindergartens nk ON nk.id = s.kindergarten_id
	AND nk.deleted_at IS NULL AND s.deleted_at IS NULL
INNER JOIN student_parents sp ON sp.student_id = s.id AND sp.deleted_at IS NULL
	AND (BINARY nk.app_channel = 'shared' OR (
		BINARY nk.app_channel = 'dedicated' AND BINARY nk.status = 'active' AND s.status = 1
		AND EXISTS (SELECT 1 FROM classes nc WHERE nc.id = s.class_id
			AND nc.kindergarten_id = s.kindergarten_id AND nc.status = 1 AND nc.deleted_at IS NULL)
		AND EXISTS (
			SELECT 1 FROM users u
			JOIN user_roles r ON r.user_id = u.id AND BINARY r.role = 'parent' AND r.deleted_at IS NULL
			JOIN parent_profiles pp ON pp.user_id = u.id AND pp.kindergarten_id = r.kindergarten_id
				AND pp.status = 1 AND pp.deleted_at IS NULL
			JOIN dedicated_contacts dc ON dc.user_id = u.id AND dc.kindergarten_id = r.kindergarten_id
				AND BINARY dc.role = 'parent' AND dc.active = 1 AND dc.confirmed = 1 AND dc.auth_version > 0
			WHERE u.id = sp.user_id AND u.deleted_at IS NULL AND r.kindergarten_id = s.kindergarten_id
				AND NOT EXISTS (SELECT 1 FROM user_roles other
					WHERE other.user_id = u.id AND other.deleted_at IS NULL
						AND (BINARY other.role <> 'parent' OR COALESCE(other.kindergarten_id, 0) = 0
							OR (other.kindergarten_id = r.kindergarten_id AND other.id <> r.id)))
		)
	))`

// MessageGuardianGrant 只在当前请求内传递，不能让复核后的新授权接续旧投递。
type MessageGuardianGrant struct {
	ContactID     uint64
	MemberVersion uint64
}

// EligibleMessageGuardians 在家长聚合前取出本园唯一的授权版本。共享园不绑定版本。
func EligibleMessageGuardians(q *gorm.DB) *gorm.DB {
	return q.Joins(MessageGuardianJoins).
		Joins(`LEFT JOIN dedicated_contacts mg ON BINARY nk.app_channel = 'dedicated'
			AND mg.kindergarten_id = nk.id AND mg.role = 'parent' AND mg.user_id = sp.user_id`)
}

func messageGuardianQuery(db *gorm.DB, kg, student, user uint64, grant *MessageGuardianGrant) *gorm.DB {
	q := db.Session(&gorm.Session{NewDB: true}).Table("students AS s").
		Where("s.kindergarten_id = ? AND s.id = ? AND sp.user_id = ?", kg, student, user)
	if grant == nil {
		return q.Joins(MessageGuardianJoins)
	}
	return EligibleMessageGuardians(q).Where("mg.id = ? AND mg.auth_version = ?", grant.ContactID, grant.MemberVersion)
}

// CreateGuardianMessage 只用于专属园普通站内消息。按名册变更的锁序先锁园所，
// 再当前读复核本次选中的原家长和孩子。授权失效时取消投递，保留原统计义务。
func (r *MessageRepo) CreateGuardianMessage(ctx context.Context, msg *domain.Message, grant MessageGuardianGrant, classID uint64) (bool, error) {
	var sent bool
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var garden uint64
		locked := tx.Raw(`SELECT id FROM kindergartens WHERE id = ? AND BINARY app_channel = 'dedicated'
			AND BINARY status = 'active' AND deleted_at IS NULL FOR SHARE`, msg.KindergartenID).Scan(&garden)
		if locked.Error != nil || garden == 0 {
			return locked.Error
		}
		// 外层 FOR SHARE 不锁 EXISTS 内的账号和角色。另一园也能改变同一
		// 账号的角色，按账号、全部有效角色的顺序锁到本次消息提交。
		// 读取角色本身，避免只锁覆盖查询的二级索引而漏锁角色行。
		var roles []domain.UserRole
		lockedRoles := tx.Raw(`SELECT r.id, r.role FROM users u
			JOIN user_roles r ON r.user_id = u.id AND r.deleted_at IS NULL
			WHERE u.id = ? AND u.deleted_at IS NULL FOR SHARE`, msg.UserID).Scan(&roles)
		if lockedRoles.Error != nil || len(roles) == 0 {
			return lockedRoles.Error
		}
		q := messageGuardianQuery(tx, msg.KindergartenID, msg.StudentID, msg.UserID, &grant)
		if classID != 0 {
			q = q.Where("s.class_id = ?", classID)
		}
		var recipient uint64
		match := q.Select("sp.user_id").Limit(1).Clauses(clause.Locking{Strength: "SHARE"}).Scan(&recipient)
		if match.Error != nil || recipient == 0 {
			return match.Error
		}
		// 保持 GORM 的发送者写保护和同一笔事务。
		result := tx.Create(msg)
		sent = result.RowsAffected == 1
		return result.Error
	})
	return sent && err == nil, err
}
