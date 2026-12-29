package service

import (
	"context"
	"unicode/utf8"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
)

// This key identifies a display profile, not a login or a permission.
// Miniapp members are bound to the exact identity and assignment version.
// For an admin, IdentityID is the local admin role row. The other two
// coordinates stay zero, so a replacement admin cannot inherit an alias.
type dedicatedUserProfile struct {
	KindergartenID uint64
	UserID         uint64
	SourceRole     string
	IdentityID     uint64
	ContactID      uint64
	MemberVersion  uint64
	Nickname       string
	Gender         int
	Avatar         string
}

func (dedicatedUserProfile) TableName() string { return "dedicated_user_profiles" }

func profileDatabase(ctx context.Context) (*gorm.DB, bool) {
	if m, ok := sessionFrom(ctx); ok {
		return m.pairs.db, true
	}
	if scope := mediaFrom(ctx); scope.admin {
		return scope.db, true
	}
	return nil, false
}

func profileKey(ctx context.Context, tx *gorm.DB, uid uint64, write bool) (dedicatedUserProfile, error) {
	p := dedicatedUserProfile{UserID: uid}
	if m, ok := sessionFrom(ctx); ok {
		if m.uid != uid || uid == 0 {
			return p, ErrTokenRevoked
		}
		if m.proof.AlbumReadOnly {
			return p, ErrMediaForbidden
		}
		if m.retryOnly || m.proof.ContactID == 0 {
			if write {
				return p, ErrMediaForbidden
			}
			// A pending identity has no display data, including global account data.
			return p, nil
		}
		if write {
			if err := m.lockGrant(tx, uid, m.app.KindergartenID, m.proof.Role); err != nil {
				return p, err
			}
		}
		p.KindergartenID, p.SourceRole = m.app.KindergartenID, m.proof.Role
		p.IdentityID, p.ContactID, p.MemberVersion = m.proof.IdentityID, m.proof.ContactID, m.proof.MemberVersion
		return p, nil
	}
	scope := mediaFrom(ctx)
	if !scope.admin || scope.uid != uid || uid == 0 || scope.kg == 0 {
		return p, ErrTokenRevoked
	}
	if write {
		if err := (&mediaRead{mediaScope: scope, tx: tx}).lock(ctx); err != nil {
			return p, err
		}
	}
	var roles []domain.UserRole
	if err := tx.Select("id").Where("user_id=? AND kindergarten_id=? AND role='admin'", uid, scope.kg).Limit(2).Find(&roles).Error; err != nil {
		return p, ErrAuthStorageUnavailable
	}
	if len(roles) != 1 || roles[0].ID == 0 {
		return p, ErrTokenRevoked
	}
	p.KindergartenID, p.SourceRole, p.IdentityID = scope.kg, auth.ClientScopeAdminWeb, roles[0].ID
	return p, nil
}

func readDedicatedProfile(ctx context.Context, tx *gorm.DB, uid uint64) (dedicatedUserProfile, error) {
	key, err := profileKey(ctx, tx, uid, false)
	if err != nil || key.IdentityID == 0 {
		return key, err
	}
	var rows []dedicatedUserProfile
	err = tx.Where("kindergarten_id=? AND user_id=? AND source_role=? AND identity_id=? AND contact_id=? AND member_version=?", key.KindergartenID, key.UserID, key.SourceRole, key.IdentityID, key.ContactID, key.MemberVersion).Limit(2).Find(&rows).Error
	if err != nil || len(rows) > 1 {
		return key, ErrAuthStorageUnavailable
	}
	if len(rows) == 0 {
		return key, nil
	}
	return rows[0], nil
}

func displayProfile(ctx context.Context, user *domain.User) (*domain.User, error) {
	db, scoped := profileDatabase(ctx)
	if !scoped {
		return user, nil
	}
	p, err := readDedicatedProfile(ctx, db.WithContext(ctx), user.ID)
	if err != nil {
		return nil, err
	}
	view := *user
	view.Nickname, view.Gender, view.Avatar = p.Nickname, p.Gender, p.Avatar
	return &view, nil
}

// Only caller-selected fields are updated. Concurrent nickname and avatar
// edits cannot overwrite each other or touch users or another assignment.
func writeDedicatedProfile(ctx context.Context, db *gorm.DB, uid uint64, nickname string, gender int, avatar *string) (string, error) {
	if utf8.RuneCountInString(nickname) > 64 {
		return "", ErrMediaForbidden
	}
	var ref string
	err := db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		p, err := profileKey(ctx, tx, uid, true)
		if err != nil {
			return err
		}
		var columns []string
		if nickname != "" {
			p.Nickname = nickname
			columns = append(columns, "nickname")
		}
		if gender >= 0 {
			p.Gender = gender
			columns = append(columns, "gender")
		}
		if avatar != nil {
			if p.SourceRole == auth.ClientScopeAdminWeb {
				ref, err = adminMediaReference(ctx, tx, p.KindergartenID, uid, "avatar", *avatar)
			} else {
				ref, err = imageReference(ctx, tx, p.KindergartenID, uid, "avatar", *avatar)
			}
			if err != nil {
				return err
			}
			if utf8.RuneCountInString(ref) > 512 {
				return ErrMediaForbidden
			}
			p.Avatar = ref
			columns = append(columns, "avatar")
		}
		if len(columns) == 0 {
			return nil
		}
		return tx.Clauses(clause.OnConflict{DoUpdates: clause.AssignmentColumns(columns)}).Create(&p).Error
	})
	if err != nil {
		return "", err
	}
	return ref, nil
}
