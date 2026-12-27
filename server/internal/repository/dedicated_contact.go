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

const rosterPhoneSQL = "CASE WHEN rk.app_channel='dedicated' THEN dc.phone WHEN rk.app_channel='shared' THEN users.phone END"

// The search predicate uses the same phone source as the returned roster.
func rosterPhoneSearch(q *gorm.DB, kg uint64, role string) *gorm.DB {
	return q.Joins("JOIN kindergartens rk ON rk.id=? AND rk.deleted_at IS NULL", kg).
		Joins("LEFT JOIN dedicated_contacts dc ON dc.kindergarten_id=rk.id AND dc.role=? AND dc.user_id=users.id", role)
}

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
	// A multi-step enrollment can already hold a snapshot from before a
	// concurrent registration and release. Read the current history key.
	var found []uint64
	err := r.db.WithContext(ctx).Table("dedicated_contact_history").Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("kindergarten_id=? AND role=? AND phone=?", kg, role, phone).Limit(1).Pluck("kindergarten_id", &found).Error
	return len(found) != 0, err
}

// RecordPhoneUse records only prior use in this garden and role. The caller
// holds the garden and member locks. A missing or malformed legacy number is
// not evidence and can never create a contact or make a member eligible.
func (r *DedicatedContactRepo) RecordPhoneUse(ctx context.Context, kg uint64, role, raw string) error {
	if kg == 0 || (role != domain.ClientRoleTeacher && role != domain.ClientRoleParent) {
		return ErrContactConflict
	}
	phone := domain.NormalizeDedicatedPhone(raw)
	if phone == "" {
		return nil
	}
	return r.db.WithContext(ctx).Exec("INSERT INTO dedicated_contact_history(kindergarten_id,role,phone) VALUES(?,?,?) ON DUPLICATE KEY UPDATE phone=phone", kg, role, phone).Error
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
		return NewDedicatedContactRepo(tx).RecordPhoneUse(ctx, row.KindergartenID, row.Role, row.Phone)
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

// TouchMembers invalidates only currently active members. The ordered locking
// read deduplicates the affected users even when two children share a guardian.
func (r *DedicatedContactRepo) TouchMembers(ctx context.Context, kg uint64, role string, users []uint64) error {
	if len(users) == 0 {
		return nil
	}
	var rows []uint64
	err := contactScope(r.db.WithContext(ctx), kg, role).Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("active=1 AND user_id IN ?", users).Order("user_id ASC").Pluck("id", &rows).Error
	if err != nil || len(rows) == 0 {
		return err
	}
	return contactScope(r.db.WithContext(ctx), kg, role).Where("id IN ?", rows).
		UpdateColumn("auth_version", gorm.Expr("auth_version+1")).Error
}

func (r *DedicatedContactRepo) TouchGuardians(ctx context.Context, kg uint64, studentIDs []uint64) error {
	if len(studentIDs) == 0 {
		return nil
	}
	var ids []uint64
	err := r.db.WithContext(ctx).Model(&domain.StudentParent{}).Clauses(clause.Locking{Strength: "UPDATE"}).
		Joins("JOIN students st ON st.id=student_parents.student_id AND st.kindergarten_id=? AND st.deleted_at IS NULL", kg).
		Where("student_parents.student_id IN ?", studentIDs).Order("student_parents.user_id,student_parents.student_id").
		Pluck("student_parents.user_id", &ids).Error
	if err != nil {
		return err
	}
	return r.TouchMembers(ctx, kg, domain.ClientRoleParent, ids)
}
