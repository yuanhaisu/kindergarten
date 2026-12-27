package service

import (
	"context"
	"errors"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
)

func (r IdentityMergeRequest) landing() uint64 {
	if r.TeacherInvitation != nil {
		return r.TeacherInvitation.KindergartenID
	}
	return r.ParentProfileKindergartenID
}

func (r IdentityMergeRequest) targetMissing() error {
	if r.TeacherInvitation != nil {
		return ErrBindInviteInvalid
	}
	return ErrBindPhoneNotEnrolled
}

// 合并前用当前读锁住预录资格，签发前再读一次。角色必须来自指定园所，
// 即使同一账号还有其他可用角色，也不能用另一园的资格完成绑定。
func (r IdentityMergeRequest) verifyTarget(db *gorm.DB, target *domain.User, lock bool) error {
	if r.client == nil || r.client.ID == 0 || r.landing() == 0 {
		return r.targetMissing()
	}
	if r.TeacherInvitation == nil && (r.client.Role != domain.ClientRoleParent ||
		r.verifiedPhone == "" || target.Phone != r.verifiedPhone) {
		return ErrBindPhoneNotEnrolled
	}
	query := func() *gorm.DB {
		if lock {
			return db.Clauses(clause.Locking{Strength: "SHARE"})
		}
		return db
	}
	var client domain.Client
	err := query().First(&client, r.client.ID).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrClientUnavailable
	}
	if err != nil {
		return err
	}
	if !client.IsEnabled() || client.AppID != r.AppID || client.Role != r.client.Role ||
		client.ScopeKind != r.client.ScopeKind || client.ScopeID != r.client.ScopeID {
		return ErrClientUnavailable
	}
	var kg domain.Kindergarten
	if err := query().First(&kg, r.landing()).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return r.targetMissing()
		}
		return err
	}
	if !client.ServesKindergarten(&kg) {
		if r.TeacherInvitation != nil {
			return ErrBindInviteChannelMismatch
		}
		return ErrBindPhoneChannelMismatch
	}
	if kg.Status != domain.KindergartenStatusActive {
		return ErrKindergartenSuspended
	}
	if r.TeacherInvitation != nil {
		current, err := findTeacherEmployment(db.Statement.Context, query(), kg.ID, target.ID)
		if err != nil {
			return err
		}
		if client.Role != domain.ClientRoleTeacher || !current.accepts(r.TeacherInvitation) {
			return ErrBindInviteInvalid
		}
		return nil
	}
	var role domain.UserRole
	err = query().Where("user_id = ? AND kindergarten_id = ? AND role = ?", target.ID, kg.ID, client.Role).
		First(&role).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return r.targetMissing()
	}
	if err != nil {
		return err
	}
	if role.Role != client.Role {
		return r.targetMissing()
	}
	// 共享预录可能还没有家长档案，首次合并时允许补齐。已经禁用或被撤销
	// 的档案不能借绑定恢复，签发时也不再允许缺档。
	var profile domain.ParentProfile
	err = query().Unscoped().Where("user_id = ? AND kindergarten_id = ?", target.ID, kg.ID).First(&profile).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		if lock {
			return nil
		}
		return ErrBindPhoneNotEnrolled
	}
	if err != nil {
		return err
	}
	if profile.Status != 1 || profile.DeletedAt.Valid {
		return ErrBindPhoneNotEnrolled
	}
	return nil
}

func (s *IdentityMergeService) CurrentBindingTarget(ctx context.Context, req IdentityMergeRequest) (*domain.User, error) {
	db := s.db.WithContext(ctx)
	var target domain.User
	if err := db.First(&target, req.TargetUserID).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, req.targetMissing()
		}
		return nil, err
	}
	if err := req.verifyTarget(db, &target, false); err != nil {
		return nil, err
	}
	return &target, nil
}

// 只在合并提交后签发，不持有数据库锁调用会话存储。签发使用本次选择的园所，
// 而成员列表保留该端可服务的全部园所。
func (s *AuthService) issueBindingLogin(ctx context.Context, target *domain.User, req IdentityMergeRequest, expected *domain.UserIdentity) (*LoginResult, []ParentBoundKindergarten, error) {
	roles, err := s.userRoleRepo.FindByUserID(ctx, req.TargetUserID)
	if err != nil {
		return nil, nil, err
	}
	roles, kgs, err := s.resolveClientMemberRoles(ctx, roles, req.client)
	if err != nil {
		return nil, nil, err
	}
	scoped := filterRolesByKindergarten(roles, req.landing())
	if len(scoped) == 0 {
		return nil, nil, req.targetMissing()
	}
	login, err := s.issueLogin(ctx, target, scoped, req.client, expected, &req)
	if err != nil {
		return nil, nil, err
	}
	if req.TeacherInvitation != nil {
		return login, nil, nil
	}
	return login, membershipsFromRoles(orderRolesLandingFirst(roles, req.landing()), kgs), nil
}
