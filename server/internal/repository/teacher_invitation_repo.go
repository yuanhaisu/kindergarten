package repository

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
)

type TeacherInvitationRepo struct {
	db *gorm.DB
}

func NewTeacherInvitationRepo(db *gorm.DB) *TeacherInvitationRepo {
	return &TeacherInvitationRepo{db: db}
}

func (r *TeacherInvitationRepo) WithDB(tx *gorm.DB) *TeacherInvitationRepo {
	return NewTeacherInvitationRepo(tx)
}

// ErrTeacherInvitationNotPending 邀请已被使用（或已被另一账号消费）。
//
// 绑定流程需要区分「不存在/过期」与「已被使用」：前者客户端提示重新索取
// 邀请码，后者要提示联系园所。仓储层只表达状态事实，映射留给 service。
var ErrTeacherInvitationNotPending = errors.New("TEACHER_INVITATION_NOT_PENDING")

// ErrTeacherInvitationInvalid 邀请在绑定过程中被撤销、到期或变更。
var ErrTeacherInvitationInvalid = errors.New("TEACHER_INVITATION_INVALID")

// FindByToken 按 token 读取邀请，**不过滤状态与有效期**。
//
// 绑定流程必须能区分「不存在」「已使用」「已过期」三种失败；旧实现把三者
// 都过滤成 nil，调用方无法给出可行动的提示（#168）。
func (r *TeacherInvitationRepo) FindByToken(ctx context.Context, token string) (*domain.TeacherInvitation, error) {
	var inv domain.TeacherInvitation
	err := r.db.WithContext(ctx).
		Where("token = ?", token).
		First(&inv).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &inv, err
}

// FindPendingByUserID 查找某教师待使用的邀请。
func (r *TeacherInvitationRepo) FindPendingByUserID(ctx context.Context, userID, kindergartenID uint64) (*domain.TeacherInvitation, error) {
	var inv domain.TeacherInvitation
	err := r.db.WithContext(ctx).
		Where("user_id = ? AND kindergarten_id = ? AND status = ? AND expires_at > ?",
			userID, kindergartenID, domain.TeacherInvitationPending, time.Now()).
		Order("id DESC").
		First(&inv).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &inv, err
}

func (r *TeacherInvitationRepo) Create(ctx context.Context, inv *domain.TeacherInvitation) error {
	return r.db.WithContext(ctx).Create(inv).Error
}

// MarkUsed 在调用方的身份合并事务内锁定并消费原邀请，不修改身份或邀请归属。
func (r *TeacherInvitationRepo) MarkUsed(ctx context.Context, expected *domain.TeacherInvitation) error {
	if expected == nil || expected.ID == 0 || expected.UserID == 0 || expected.KindergartenID == 0 {
		return ErrTeacherInvitationInvalid
	}
	tx := r.db.WithContext(ctx)
	var current domain.TeacherInvitation
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&current, expected.ID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrTeacherInvitationInvalid
	}
	if err != nil {
		return err
	}
	if current.Status == domain.TeacherInvitationUsed {
		return ErrTeacherInvitationNotPending
	}
	if current.Status != domain.TeacherInvitationPending || current.UserID != expected.UserID ||
		current.KindergartenID != expected.KindergartenID || current.Token != expected.Token ||
		!current.CreatedAt.Equal(expected.CreatedAt) ||
		!current.ExpiresAt.After(time.Now()) {
		return ErrTeacherInvitationInvalid
	}
	res := tx.Model(&current).Where("status = ?", domain.TeacherInvitationPending).
		Update("status", domain.TeacherInvitationUsed)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return ErrTeacherInvitationNotPending
	}
	return nil
}

// RevokePending 作废该教师在本园的全部待使用邀请，保留其他园所及已使用记录。
func (r *TeacherInvitationRepo) RevokePending(ctx context.Context, userID, kindergartenID uint64) error {
	return r.db.WithContext(ctx).
		Where("user_id = ? AND kindergarten_id = ? AND status = ?", userID, kindergartenID, domain.TeacherInvitationPending).
		Delete(&domain.TeacherInvitation{}).Error
}
