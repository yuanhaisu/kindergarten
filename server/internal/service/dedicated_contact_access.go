package service

import (
	"context"
	"errors"
	"fmt"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

func (actor SupportActor) memberRole() string {
	if actor.Role == "" {
		return domain.ClientRoleParent
	}
	return actor.Role
}

// All three paths (listing, mutation and remaining identities) use the same
// exact application scope. Disabled apps are still eligible for revocation.
func supportIdentityQuery(db *gorm.DB, actor SupportActor, uid uint64) *gorm.DB {
	q := db.Model(&domain.UserIdentity{}).Where("user_identities.user_id=?", uid)
	if actor.Kind == SupportActorPlatform {
		return q
	}
	return q.Joins("JOIN clients c ON c.app_id=user_identities.app_id AND BINARY c.app_id=BINARY user_identities.app_id AND c.deleted_at IS NULL AND c.role=?", actor.memberRole()).
		Joins("JOIN kindergartens k ON k.id=? AND k.deleted_at IS NULL", actor.KindergartenID).
		Joins("JOIN user_roles ur ON ur.user_id=user_identities.user_id AND ur.kindergarten_id=k.id AND ur.role=c.role AND ur.deleted_at IS NULL").
		Joins("LEFT JOIN miniapp_endpoints e ON e.client_id=c.id AND e.kindergarten_id=k.id AND e.role=c.role").
		Where(`(k.app_channel='shared' AND c.scope_kind='shared' AND c.scope_id=0)
            OR (k.app_channel='dedicated' AND c.scope_kind='kindergarten' AND c.scope_id=k.id AND e.client_id IS NOT NULL)`)
}

func supportIdentityList(ctx context.Context, db *gorm.DB, actor SupportActor, uid uint64) ([]domain.UserIdentity, error) {
	var rows []domain.UserIdentity
	err := supportIdentityQuery(db.WithContext(ctx), actor, uid).Distinct("user_identities.*").Order("user_identities.id ASC").Find(&rows).Error
	return rows, err
}

// The account has one shared password login, so an admin must never change
// that login or a shared identity on behalf of members of other gardens.
func exclusiveRosterUser(tx *gorm.DB, kg uint64, role string, uid uint64) error {
	return restrictRosterRoles(tx, kg, uid, []string{role})
}

// Shared account corrections deliberately go through parent support for a
// same-garden teacher who is also a parent. Never extend that authority to
// another garden, a staff admin, or a dedicated application.
func sharedSupportScope(tx *gorm.DB, kg uint64, actor SupportActor, uid uint64) error {
	role := actor.memberRole()
	if !actor.ManagesBothRoles || (role != domain.ClientRoleParent && role != domain.ClientRoleTeacher) {
		return exclusiveRosterUser(tx, kg, role, uid)
	}
	return restrictRosterRoles(tx, kg, uid, []string{domain.ClientRoleParent, domain.ClientRoleTeacher})
}
func restrictRosterRoles(tx *gorm.DB, kg, uid uint64, allowed []string) error {
	var others []domain.UserRole
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("user_id=? AND (kindergarten_id IS NULL OR kindergarten_id<>? OR role NOT IN ?)", uid, kg, allowed).
		Limit(1).Find(&others).Error
	if err != nil {
		return err
	}
	if len(others) > 0 {
		return ErrDedicatedContactReview
	}
	return nil
}

func localIdentityRemains(tx *gorm.DB, kg uint64, role string, uid uint64) error {
	var pending []domain.UserIdentity
	// Query by client ownership too: a damaged current mapping cannot hide a
	// still-bound local identity and turn a phone edit into a new authorization.
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Joins("LEFT JOIN clients c ON c.app_id=user_identities.app_id").
		Where("user_identities.user_id=?", uid).
		Where("c.id IS NULL OR c.deleted_at IS NOT NULL OR BINARY c.app_id<>BINARY user_identities.app_id OR (c.role=? AND c.scope_kind='kindergarten' AND c.scope_id=?)", role, kg).
		Limit(1).Find(&pending).Error
	if err != nil {
		return err
	}
	if len(pending) > 0 {
		return ErrSupportIdentityRemains
	}
	return nil
}

func expireRosterGrants(tx *gorm.DB, kg uint64, role string, uid uint64) error {
	if role == domain.ClientRoleTeacher {
		return repository.NewTeacherInvitationRepo(tx).RevokePending(tx.Statement.Context, uid, kg)
	}
	// A new phone owner must not inherit class-photo consent. Append a
	// revocation for this garden only, preserving the original decisions.
	var links []domain.StudentParent
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Joins("JOIN students st ON st.id=student_parents.student_id AND st.kindergarten_id=?", kg).
		Where("student_parents.user_id=?", uid).Order("student_parents.id ASC").Find(&links).Error
	if err != nil {
		return err
	}
	for _, sp := range links {
		d := domain.ClassShareDecision{KindergartenID: kg, StudentID: sp.StudentID, BindingID: sp.ID, UserID: uid, Allowed: false, Policy: sharePolicy}
		if err := tx.Create(&d).Error; err != nil {
			return err
		}
	}
	return nil
}

func revokeContact(ctx context.Context, tx *gorm.DB, kg uint64, role string, user *domain.User, active *bool) error {
	uid := user.ID
	repo := repository.NewDedicatedContactRepo(tx)
	c, err := repo.Member(ctx, kg, role, uid, true)
	if err != nil {
		return err
	}
	if c != nil {
		if active != nil {
			c.Active = *active
		}
		c.Confirmed = false
		if err := repo.Store(ctx, c); err != nil {
			if errors.Is(err, repository.ErrContactConflict) {
				return ErrSupportPhoneConflict
			}
			return err
		}
	} else {
		if err := repo.TouchMembers(ctx, kg, role, []uint64{uid}); err != nil {
			return err
		}
		if active != nil && !*active {
			// A subsequent role removal would erase the only association
			// with the previous number. Keep it separate from authorization.
			if err := repo.RecordPhoneUse(ctx, kg, role, user.Phone); err != nil {
				return err
			}
		}
	}
	return expireRosterGrants(tx, kg, role, uid)
}

func correctDedicatedPhone(ctx context.Context, tx *gorm.DB, actor SupportActor, role string, uid uint64, phone string) error {
	if phone == "" {
		return ErrSupportInvalidPhone
	}
	kg := actor.KindergartenID
	repo := repository.NewDedicatedContactRepo(tx)
	c, err := repo.Member(ctx, kg, role, uid, true)
	if err != nil {
		return err
	}
	if c == nil {
		return ErrDedicatedContactReview
	}
	if c.Phone == phone {
		return nil
	}
	if err := localIdentityRemains(tx, kg, role, uid); err != nil {
		return err
	}
	if _, err := contactHistory(tx, kg, role, phone, uid); err != nil {
		return err
	}
	other, err := repo.FindByPhone(ctx, kg, role, phone, true)
	if err != nil {
		return err
	}
	if other != nil && other.UserID != uid {
		return ErrSupportPhoneConflict
	}
	c.Phone, c.Confirmed = phone, false
	if err := repo.Store(ctx, c); err != nil {
		if errors.Is(err, repository.ErrContactConflict) {
			return ErrSupportPhoneConflict
		}
		return err
	}
	if err := expireRosterGrants(tx, kg, role, uid); err != nil {
		return err
	}
	return contactAudit(ctx, tx, actor, role, uid, "correct_phone", fmt.Sprintf("review_required version=%d", c.AuthVersion))
}

type ConfirmDedicatedContactReq struct {
	Phone       string  `json:"phone" binding:"required"`
	AuthVersion *uint64 `json:"auth_version" binding:"required"`
	Reason      string  `json:"reason" binding:"required"`
}

// ConfirmDedicatedContact records an in-person or documented review, never
// an identity transfer. The caller's permission and role are fixed by the route.
func (s *IdentitySupportService) ConfirmDedicatedContact(ctx context.Context, actor SupportActor, role string, userID uint64, req ConfirmDedicatedContactReq) error {
	if actor.Kind != SupportActorAdmin || actor.KindergartenID == 0 || actor.AdminUserID == 0 {
		return ErrSupportKindergartenRequired
	}
	if userID == 0 || (role != domain.ClientRoleParent && role != domain.ClientRoleTeacher) || actor.memberRole() != role {
		return ErrSupportUserNotFound
	}
	if req.AuthVersion == nil || (req.Reason != "in_person" && req.Reason != "records_checked") {
		return ErrDedicatedContactInvalid
	}
	phone := domain.NormalizeDedicatedPhone(req.Phone)
	if phone == "" {
		return ErrSupportInvalidPhone
	}
	actor.Role = role
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		kg, err := contactGarden(tx, actor.KindergartenID, true)
		if err != nil {
			return err
		}
		if kg.AppChannel != domain.AppChannelDedicated || kg.Status != "active" {
			return ErrSupportUserNotFound
		}
		user, err := lockRosterMember(tx, kg.ID, role, userID, true)
		if err != nil {
			return err
		}
		repo := repository.NewDedicatedContactRepo(tx)
		c, err := repo.Member(ctx, kg.ID, role, userID, true)
		if err != nil {
			return err
		}
		if c == nil {
			version, err := repo.LockReviewVersion(ctx, kg.ID, role, userID)
			if err != nil {
				return err
			}
			if *req.AuthVersion != version {
				return ErrDedicatedContactChanged
			}
			// Once a dedicated row exists, legacy conflict checks no longer
			// inspect the global phone. Keep only its scoped usage history.
			if err := repo.RecordPhoneUse(ctx, kg.ID, role, user.Phone); err != nil {
				return err
			}
			c = &domain.DedicatedContact{KindergartenID: kg.ID, Role: role, UserID: userID, Phone: phone, Active: true, AuthVersion: version}
		} else if c.AuthVersion != *req.AuthVersion || c.Phone != phone || !c.Active || c.Confirmed {
			return ErrDedicatedContactChanged
		}
		if err := checkRosterLinks(tx, kg.ID, role, userID); err != nil {
			return err
		}
		if err := localIdentityRemains(tx, kg.ID, role, userID); err != nil {
			return err
		}
		if _, err := contactHistory(tx, kg.ID, role, phone, userID); err != nil {
			return err
		}
		other, err := repo.FindByPhone(ctx, kg.ID, role, phone, true)
		if err != nil {
			return err
		}
		if other != nil && other.UserID != userID {
			return ErrSupportPhoneConflict
		}
		if err := expireRosterGrants(tx, kg.ID, role, userID); err != nil {
			return err
		}
		c.Confirmed = true
		if err := repo.Store(ctx, c); err != nil {
			if errors.Is(err, repository.ErrContactConflict) {
				return ErrSupportPhoneConflict
			}
			return err
		}
		return s.writeAuditTx(ctx, tx, actor, "confirm_contact", role, userID, fmt.Sprintf("reason=%s version=%d", req.Reason, c.AuthVersion))
	})
}

func checkRosterLinks(tx *gorm.DB, kg uint64, role string, uid uint64) error {
	var err error
	locked := tx.Clauses(clause.Locking{Strength: "UPDATE"})
	if role == domain.ClientRoleTeacher {
		err = locked.Joins("JOIN classes cls ON cls.id=class_teachers.class_id AND cls.kindergarten_id=? AND cls.deleted_at IS NULL AND cls.status=1", kg).
			Where("class_teachers.user_id=? AND class_teachers.status=1", uid).Take(&domain.ClassTeacher{}).Error
	} else {
		err = locked.Joins("JOIN students st ON st.id=student_parents.student_id AND st.kindergarten_id=? AND st.deleted_at IS NULL AND st.status=1", kg).
			Where("student_parents.user_id=?", uid).Take(&domain.StudentParent{}).Error
	}
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrDedicatedContactReview
	}
	return err
}

func rosterActor(kg, admin uint64, role, ip, ua string) SupportActor {
	return SupportActor{Kind: SupportActorAdmin, KindergartenID: kg, AdminUserID: admin, Role: role, IP: ip, UserAgent: ua}
}

func lockRosterTarget(tx *gorm.DB, actor SupportActor, uid uint64) (*domain.Kindergarten, *domain.User, error) {
	kg, err := contactGarden(tx, actor.KindergartenID, true)
	if err != nil {
		return nil, nil, err
	}
	u, err := lockRosterMember(tx, kg.ID, actor.memberRole(), uid, false)
	if errors.Is(err, ErrSupportUserNotFound) {
		return nil, nil, errors.New("NOT_FOUND")
	}
	return kg, u, err
}

// A garden profile change, grant revocation and audit either all commit or all
// roll back. Re-enabling a member does not restore an earlier confirmation.
func updateRosterStatus(ctx context.Context, db *gorm.DB, actor SupportActor, uid uint64, status int8, reason string) (time.Time, error) {
	if actor.KindergartenID == 0 {
		return time.Time{}, errors.New("NO_KINDERGARTEN")
	}
	if status != 1 && status != 2 {
		return time.Time{}, errors.New("INVALID_STATUS")
	}
	var row struct {
		ID        uint64
		Status    int8
		UpdatedAt time.Time
	}
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		kg, user, err := lockRosterTarget(tx, actor, uid)
		if err != nil {
			return err
		}
		var model any = &domain.ParentProfile{}
		if actor.Role == domain.ClientRoleTeacher {
			model = &domain.TeacherProfile{}
		}
		err = tx.Model(model).Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("kindergarten_id=? AND user_id=?", kg.ID, uid).Take(&row).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return errors.New("NOT_FOUND")
		}
		if err != nil {
			return err
		}
		// Do not let an unused invitation cross a departure, even when an
		// administrator repeats the disable command on legacy records.
		if actor.Role == domain.ClientRoleTeacher && (status != 1 || row.Status != 1) &&
			(kg.AppChannel == domain.AppChannelShared || row.Status == status) {
			if err := expireRosterGrants(tx, kg.ID, actor.Role, uid); err != nil {
				return err
			}
		}
		if row.Status == status {
			return nil
		}
		if kg.AppChannel == domain.AppChannelDedicated {
			active := status == 1
			if err := revokeContact(ctx, tx, kg.ID, actor.Role, user, &active); err != nil {
				return err
			}
		}
		row.UpdatedAt = time.Now()
		if err := tx.Model(model).Where("id=?", row.ID).Updates(map[string]any{"status": status, "updated_at": row.UpdatedAt}).Error; err != nil {
			return err
		}
		return contactAudit(ctx, tx, actor, actor.Role, uid, "update_status", fmt.Sprintf(`{"status":%d,"reason":%q}`, status, reason))
	})
	return row.UpdatedAt, err
}

// Local assignments can change without changing a phone. The previous
// authorization revision must still become unusable on other instances.
func touchCurrentMember(ctx context.Context, tx *gorm.DB, kg uint64, role string, uid uint64) error {
	return repository.NewDedicatedContactRepo(tx).TouchMembers(ctx, kg, role, []uint64{uid})
}
