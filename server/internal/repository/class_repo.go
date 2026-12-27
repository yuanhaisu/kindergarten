package repository

import (
	"context"
	"errors"
	"maps"
	"slices"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
)

type ClassRepo struct {
	db *gorm.DB
}

func NewClassRepo(db *gorm.DB) *ClassRepo {
	return &ClassRepo{db: db}
}

func (r *ClassRepo) CountInKindergarten(ctx context.Context, kindergartenID uint64) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.Class{}).
		Where("kindergarten_id = ?", kindergartenID).
		Count(&n).Error
	return n, err
}

func (r *ClassRepo) List(
	ctx context.Context,
	kindergartenID uint64,
	grade, keyword string,
	offset, limit int,
) ([]domain.Class, int64, error) {
	q := r.db.WithContext(ctx).Model(&domain.Class{}).Where("kindergarten_id = ?", kindergartenID)
	if grade != "" {
		q = q.Where("grade = ?", grade)
	}
	if keyword != "" {
		q = q.Where("name LIKE ?", "%"+keyword+"%")
	}
	var total int64
	if err := q.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var list []domain.Class
	if err := q.Order("id DESC").Offset(offset).Limit(limit).Find(&list).Error; err != nil {
		return nil, 0, err
	}
	return list, total, nil
}

func (r *ClassRepo) FindByID(ctx context.Context, kindergartenID, classID uint64) (*domain.Class, error) {
	var c domain.Class
	err := r.db.WithContext(ctx).
		Where("id = ? AND kindergarten_id = ?", classID, kindergartenID).
		First(&c).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &c, err
}

func (r *ClassRepo) Create(ctx context.Context, c *domain.Class) error {
	return r.db.WithContext(ctx).Create(c).Error
}

func (r *ClassRepo) Save(ctx context.Context, c *domain.Class) error {
	return r.db.WithContext(ctx).Save(c).Error
}

func (r *ClassRepo) Delete(ctx context.Context, kindergartenID, classID uint64) error {
	res := r.db.WithContext(ctx).
		Where("id = ? AND kindergarten_id = ?", classID, kindergartenID).
		Delete(&domain.Class{})
	return res.Error
}

func (r *ClassRepo) CountStudentsInClass(ctx context.Context, kindergartenID, classID uint64) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.Student{}).
		Where("kindergarten_id = ? AND class_id = ? AND status = ?", kindergartenID, classID, 1).
		Count(&n).Error
	return n, err
}

func (r *ClassRepo) CountStudentsByClassIDs(ctx context.Context, kindergartenID uint64, classIDs []uint64) (map[uint64]int64, error) {
	out := make(map[uint64]int64)
	if len(classIDs) == 0 {
		return out, nil
	}
	type row struct {
		ClassID uint64 `gorm:"column:class_id"`
		Cnt     int64  `gorm:"column:cnt"`
	}
	var rows []row
	err := r.db.WithContext(ctx).Model(&domain.Student{}).
		Select("class_id, COUNT(*) AS cnt").
		Where("kindergarten_id = ? AND status = ? AND class_id IN ?", kindergartenID, 1, classIDs).
		Group("class_id").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, x := range rows {
		out[x.ClassID] = x.Cnt
	}
	return out, nil
}

func (r *ClassRepo) ListTeachersByClassIDs(ctx context.Context, classIDs []uint64) ([]domain.ClassTeacher, error) {
	if len(classIDs) == 0 {
		return nil, nil
	}
	var list []domain.ClassTeacher
	err := r.db.WithContext(ctx).
		Preload("User", func(q *gorm.DB) *gorm.DB { return q.Omit("phone") }).
		Where("class_id IN ?", classIDs).
		Order("class_id ASC, id ASC").
		Find(&list).Error
	if err != nil || len(list) == 0 {
		return list, err
	}
	// Class details mask this number in the service. Resolve it per assignment,
	// since a legacy teacher can have an unrelated number in another garden.
	var rows []struct {
		ClassID, UserID uint64
		Phone           string
	}
	err = r.db.WithContext(ctx).Table("class_teachers ct").
		Select(`ct.class_id, ct.user_id, CASE WHEN k.app_channel='shared' THEN u.phone
			WHEN k.app_channel='dedicated' AND dc.active=1 AND dc.confirmed=1 THEN dc.phone ELSE '' END AS phone`).
		Joins("JOIN classes cl ON cl.id=ct.class_id AND cl.deleted_at IS NULL").
		Joins("JOIN kindergartens k ON k.id=cl.kindergarten_id AND k.deleted_at IS NULL").
		Joins("JOIN users u ON u.id=ct.user_id AND u.deleted_at IS NULL").
		Joins("LEFT JOIN dedicated_contacts dc ON dc.kindergarten_id=k.id AND dc.user_id=ct.user_id AND dc.role='teacher'").
		Where("ct.class_id IN ? AND ct.deleted_at IS NULL", classIDs).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	byAssignment := make(map[[2]uint64]string, len(rows))
	for _, row := range rows {
		byAssignment[[2]uint64{row.ClassID, row.UserID}] = row.Phone
	}
	for i, row := range list {
		if row.User != nil {
			u := *row.User // Preload may reuse a single User across multiple classes.
			u.Phone = byAssignment[[2]uint64{row.ClassID, row.UserID}]
			list[i].User = &u
		}
	}
	return list, nil
}

// ChangedTeacherIDs compares the assignment set, independently of input order,
// row IDs or timestamps. It works for both teacher- and class-oriented edits.
func ChangedTeacherIDs(before, after []domain.ClassTeacher) []uint64 {
	type key struct{ uid, class uint64 }
	previous := make(map[key]domain.ClassTeacher, len(before))
	changed := make(map[uint64]bool)
	for _, r := range before {
		previous[key{r.UserID, r.ClassID}] = r
	}
	for _, r := range after {
		k := key{r.UserID, r.ClassID}
		old, found := previous[k]
		if !found || old.Title != r.Title || old.Status != r.Status {
			changed[r.UserID] = true
		}
		delete(previous, k)
	}
	for k := range previous {
		changed[k.uid] = true
	}
	return slices.Sorted(maps.Keys(changed))
}

func (r *ClassRepo) replaceClassTeachersTx(tx *gorm.DB, classID uint64, teachers []domain.ClassTeacher) error {
	var kg domain.Kindergarten
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id=(SELECT kindergarten_id FROM classes WHERE id=? AND deleted_at IS NULL)", classID).Take(&kg).Error
	if err != nil {
		return err
	}
	previous := []domain.ClassTeacher{}
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("class_id=?", classID).
		Order("user_id ASC").Find(&previous).Error; err != nil {
		return err
	}
	next := map[uint64]domain.ClassTeacher{}
	for i := range teachers {
		row := &teachers[i]
		if _, ok := next[row.UserID]; ok {
			return errors.New("DUPLICATE_TEACHER")
		}
		row.ClassID = classID
		row.ID = 0
		if row.Status == 0 {
			row.Status = 1
		}
		next[row.UserID] = *row
	}
	changed := ChangedTeacherIDs(previous, teachers)
	if len(changed) == 0 {
		return nil
	}
	if kg.AppChannel == domain.AppChannelDedicated {
		var valid []uint64
		err := tx.Model(&domain.UserRole{}).Clauses(clause.Locking{Strength: "UPDATE"}).
			Joins("JOIN teacher_profiles p ON p.user_id=user_roles.user_id AND p.kindergarten_id=user_roles.kindergarten_id AND p.status=1 AND p.deleted_at IS NULL").
			Where("user_roles.kindergarten_id=? AND user_roles.role='teacher' AND user_roles.user_id IN ?", kg.ID, changed).
			Order("user_roles.user_id ASC").Pluck("user_roles.user_id", &valid).Error
		if err != nil {
			return err
		}
		for _, uid := range changed {
			if _, added := next[uid]; added && !slices.Contains(valid, uid) {
				return errors.New("TEACHER_NOT_IN_KINDERGARTEN")
			}
		}
		if err := NewDedicatedContactRepo(tx).TouchMembers(tx.Statement.Context, kg.ID, domain.ClientRoleTeacher, changed); err != nil {
			return err
		}
		if err := tx.Where("kindergarten_id=? AND user_id IN ? AND status=?", kg.ID, changed, domain.TeacherInvitationPending).Delete(&domain.TeacherInvitation{}).Error; err != nil {
			return err
		}
	}
	if err := tx.Unscoped().Where("class_id=? AND user_id IN ?", classID, changed).Delete(&domain.ClassTeacher{}).Error; err != nil {
		return err
	}
	for _, uid := range changed {
		if row, ok := next[uid]; ok {
			if err := tx.Create(&row).Error; err != nil {
				return err
			}
		}
	}
	return nil
}

func (r *ClassRepo) ReplaceClassTeachers(ctx context.Context, classID uint64, teachers []domain.ClassTeacher) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return r.replaceClassTeachersTx(tx, classID, teachers)
	})
}

func (r *ClassRepo) CountStudentsInClassWithIDs(
	ctx context.Context,
	kindergartenID, classID uint64,
	studentIDs []uint64,
) (int64, error) {
	if len(studentIDs) == 0 {
		return 0, nil
	}
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.Student{}).
		Where("kindergarten_id = ? AND class_id = ? AND status = ? AND id IN ?", kindergartenID, classID, 1, studentIDs).
		Count(&n).Error
	return n, err
}

func (r *ClassRepo) ListStudentsPreview(ctx context.Context, kindergartenID, classID uint64, limit int) ([]domain.Student, error) {
	var list []domain.Student
	err := r.db.WithContext(ctx).
		Where("kindergarten_id = ? AND class_id = ? AND status = ?", kindergartenID, classID, 1).
		Order("id ASC").
		Limit(limit).
		Find(&list).Error
	return list, err
}

func (r *ClassRepo) UpdateStudentsClass(ctx context.Context, kindergartenID, fromClassID, toClassID uint64, studentIDs []uint64) (int64, error) {
	if len(studentIDs) == 0 || fromClassID == toClassID {
		return 0, nil
	}
	ids := slices.Compact(slices.Sorted(slices.Values(studentIDs)))
	var n int64
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var kg domain.Kindergarten
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id=?", kindergartenID).Take(&kg).Error; err != nil {
			return err
		}
		var classes []uint64
		if err := tx.Model(&domain.Class{}).Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("kindergarten_id=? AND id IN ?", kg.ID, []uint64{fromClassID, toClassID}).
			Order("id").Pluck("id", &classes).Error; err != nil {
			return err
		}
		if len(classes) != 2 {
			return errors.New("CLASS_NOT_FOUND")
		}
		res := tx.Model(&domain.Student{}).Where("kindergarten_id=? AND class_id=? AND status=1 AND id IN ?", kg.ID, fromClassID, ids).Update("class_id", toClassID)
		if res.Error != nil {
			return res.Error
		}
		n = res.RowsAffected
		if n != int64(len(ids)) {
			return errors.New("PARTIAL_MOVE")
		}
		if kg.AppChannel == domain.AppChannelDedicated {
			return NewDedicatedContactRepo(tx).TouchGuardians(ctx, kg.ID, ids)
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	return n, nil
}

func (r *ClassRepo) CreateClassWithTeachers(ctx context.Context, class *domain.Class, teachers []domain.ClassTeacher) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Create(class).Error; err != nil {
			return err
		}
		return r.replaceClassTeachersTx(tx, class.ID, teachers)
	})
}
