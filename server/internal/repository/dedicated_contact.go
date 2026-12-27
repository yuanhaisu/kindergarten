package repository

import (
	"context"
	"errors"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
)

// Callers use NewDedicatedContactRepo(tx) for reads with row locks and all
// writes that are part of a membership, invitation or identity transaction.
type DedicatedContactRepo struct{ db *gorm.DB }

func NewDedicatedContactRepo(db *gorm.DB) *DedicatedContactRepo {
	return &DedicatedContactRepo{db: db}
}

var ErrContactConflict = errors.New("DEDICATED_CONTACT_CONFLICT")

func contactScope(db *gorm.DB, kg uint64, role string) *gorm.DB {
	return db.Model(&domain.DedicatedContact{}).Where("kindergarten_id=? AND role=?", kg, role)
}

func readContact(q *gorm.DB, lock bool) (*domain.DedicatedContact, error) {
	if lock {
		q = q.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	var c domain.DedicatedContact
	err := q.Take(&c).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &c, nil
}

func (r *DedicatedContactRepo) FindByUser(ctx context.Context, kg uint64, role string, uid uint64, lock bool) (*domain.DedicatedContact, error) {
	return readContact(contactScope(r.db.WithContext(ctx), kg, role).Where("user_id=? AND active=1", uid), lock)
}

func (r *DedicatedContactRepo) FindByPhone(ctx context.Context, kg uint64, role, phone string, lock bool) (*domain.DedicatedContact, error) {
	phone = domain.NormalizeDedicatedPhone(phone)
	if phone == "" {
		return nil, nil
	}
	return readContact(contactScope(r.db.WithContext(ctx), kg, role).Where("active_phone=?", phone), lock)
}

// Member includes deactivated records, exclusively for administrative changes.
func (r *DedicatedContactRepo) Member(ctx context.Context, kg uint64, role string, uid uint64, lock bool) (*domain.DedicatedContact, error) {
	return readContact(contactScope(r.db.WithContext(ctx), kg, role).Where("user_id=?", uid), lock)
}

func (r *DedicatedContactRepo) Members(ctx context.Context, kg uint64, role string, ids []uint64) (map[uint64]domain.DedicatedContact, error) {
	rows := make(map[uint64]domain.DedicatedContact, len(ids))
	if len(ids) == 0 {
		return rows, nil
	}
	var result []domain.DedicatedContact
	if err := contactScope(r.db.WithContext(ctx), kg, role).Where("user_id IN ?", ids).Find(&result).Error; err != nil {
		return nil, err
	}
	for _, c := range result {
		rows[c.UserID] = c
	}
	return rows, nil
}

// PhoneSeen is checked after locking the kindergarten and before first registration.
// This table never grants access, even if the same user is registered again.
func (r *DedicatedContactRepo) PhoneSeen(ctx context.Context, kg uint64, role, phone string) (bool, error) {
	phone = domain.NormalizeDedicatedPhone(phone)
	if phone == "" {
		return false, ErrContactConflict
	}
	var count int64
	err := r.db.WithContext(ctx).Table("dedicated_contact_history").
		Where("kindergarten_id=? AND role=? AND phone=?", kg, role, phone).Count(&count).Error
	return count > 0, err
}

// Store uses optimistic version checks even after a caller has locked a row.
// Deactivation never drops the user key. The history write shares this transaction.
func (r *DedicatedContactRepo) Store(ctx context.Context, c *domain.DedicatedContact) error {
	row := *c
	row.Phone = domain.NormalizeDedicatedPhone(row.Phone)
	if row.Phone == "" || row.UserID == 0 || row.KindergartenID == 0 ||
		(row.Role != domain.ClientRoleTeacher && row.Role != domain.ClientRoleParent) ||
		(row.Confirmed && !row.Active) || (row.ID == 0) != (row.AuthVersion == 0) {
		return ErrContactConflict
	}
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if row.ID == 0 {
			row.AuthVersion = 1
			if err := tx.Create(&row).Error; err != nil {
				return err
			}
		} else {
			res := contactScope(tx, row.KindergartenID, row.Role).
				Where("id=? AND user_id=? AND auth_version=?", row.ID, row.UserID, row.AuthVersion).
				Updates(map[string]any{"active": row.Active, "confirmed": row.Confirmed, "phone": row.Phone, "auth_version": gorm.Expr("auth_version+1")})
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected != 1 {
				return ErrContactConflict
			}
			row.AuthVersion++
		}
		return tx.Exec("INSERT INTO dedicated_contact_history(kindergarten_id,role,phone) VALUES(?,?,?) ON DUPLICATE KEY UPDATE phone=phone", row.KindergartenID, row.Role, row.Phone).Error
	})
	if IsDuplicateKey(err) {
		return ErrContactConflict
	}
	if err == nil {
		*c = row
	}
	return err
}

func (r *DedicatedContactRepo) Touch(ctx context.Context, kg uint64, role string, uid uint64) error {
	res := contactScope(r.db.WithContext(ctx), kg, role).Where("user_id=? AND active=1", uid).
		UpdateColumn("auth_version", gorm.Expr("auth_version+1"))
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return gorm.ErrRecordNotFound
	}
	return nil
}
