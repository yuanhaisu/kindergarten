package service

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

// 邀请只对本园的本次任职有效。兼顾旧数据中删除后重新建档、原邀请仍待用的情况。
type teacherEmployment struct {
	role    *domain.UserRole
	profile *domain.TeacherProfile
}

func (e *teacherEmployment) accepts(inv *domain.TeacherInvitation) bool {
	return e != nil && e.profile != nil && e.profile.Status == 1 && inv != nil &&
		!inv.CreatedAt.Before(e.role.CreatedAt) && !inv.CreatedAt.Before(e.profile.CreatedAt)
}

func findTeacherEmployment(ctx context.Context, db *gorm.DB, kgID, userID uint64) (*teacherEmployment, error) {
	role, err := repository.NewUserRoleRepo(db).FindTeacherInKindergarten(ctx, userID, kgID)
	if err != nil || role == nil || role.Role != domain.ClientRoleTeacher {
		return nil, err
	}
	profile, err := repository.NewTeacherRepo(db).FindProfile(ctx, kgID, userID)
	if err != nil {
		return nil, err
	}
	return &teacherEmployment{role: role, profile: profile}, nil
}

// 变更任职与邀请时，沿用绑定事务的顺序，依次锁住账号、角色、档案。
func lockTeacherEmployment(ctx context.Context, tx *gorm.DB, kgID, userID uint64) (*teacherEmployment, error) {
	if _, err := lockUser(tx, userID, errors.New("NOT_FOUND")); err != nil {
		return nil, err
	}
	current, err := findTeacherEmployment(ctx, tx.Clauses(clause.Locking{Strength: "UPDATE"}), kgID, userID)
	if err != nil {
		return nil, err
	}
	if current == nil {
		return nil, errors.New("NOT_FOUND")
	}
	return current, nil
}

func (s *TeacherService) replacePendingInvitation(ctx context.Context, tx *gorm.DB, kgID, userID uint64) (*domain.TeacherInvitation, error) {
	repo := s.invitationRepo.WithDB(tx)
	if err := repo.RevokePending(ctx, userID, kgID); err != nil {
		return nil, err
	}
	inv := &domain.TeacherInvitation{
		Token: generateInviteCode(), UserID: userID, KindergartenID: kgID,
		Status: domain.TeacherInvitationPending, ExpiresAt: time.Now().Add(7 * 24 * time.Hour),
	}
	if err := repo.Create(ctx, inv); err != nil {
		return nil, err
	}
	return inv, nil
}

func (s *TeacherService) issueTeacherInvitation(ctx context.Context, kgID, userID uint64, replace bool) (*domain.TeacherInvitation, error) {
	var inv *domain.TeacherInvitation
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		current, err := lockTeacherEmployment(ctx, tx, kgID, userID)
		if err != nil {
			return err
		}
		if current.profile == nil || current.profile.Status != 1 {
			return errors.New("NOT_FOUND")
		}
		if !replace {
			inv, err = s.invitationRepo.WithDB(tx).FindPendingByUserID(ctx, userID, kgID)
			if err != nil || current.accepts(inv) {
				return err
			}
		}
		inv, err = s.replacePendingInvitation(ctx, tx, kgID, userID)
		return err
	})
	return inv, err
}

func invitationInfo(inv *domain.TeacherInvitation) *TeacherInvitationInfo {
	return &TeacherInvitationInfo{
		Token: inv.Token, Status: inv.Status, ExpiresAt: inv.ExpiresAt.UTC().Format(time.RFC3339),
		CreatedAt: inv.CreatedAt.UTC().Format(time.RFC3339),
	}
}
