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
		Preload("User", func(q *gorm.DB) *gorm.DB { return q.Select("id") }).
		Where("class_id IN ?", classIDs).
		Order("class_id ASC, id ASC").
		Find(&list).Error
	if err != nil || len(list) == 0 {
		return list, err
	}
	// Scope each assignment separately: a legacy teacher may work at
	// several gardens with unrelated names and contact numbers.
	type assignment struct {
		ClassID, UserID         uint64
		Phone, Nickname, Avatar string
	}
	var rows []assignment
	name := RosterNicknameSQL("u", "k.id", domain.ClientRoleTeacher)
	err = r.db.WithContext(ctx).Table("class_teachers ct").
		Select(`ct.class_id, ct.user_id, `+name+` AS nickname,
			CASE WHEN BINARY k.app_channel='shared' THEN u.avatar ELSE '' END AS avatar,
			CASE WHEN k.app_channel='shared' THEN u.phone
			WHEN k.app_channel='dedicated' AND dc.active=1 AND dc.confirmed=1 THEN dc.phone ELSE '' END AS phone`).
		Joins("JOIN classes cl ON cl.id=ct.class_id AND cl.deleted_at IS NULL").
		Joins("JOIN kindergartens k ON k.id=cl.kindergarten_id AND k.deleted_at IS NULL").
		Joins("JOIN users u ON u.id=ct.user_id AND u.deleted_at IS NULL").
		Joins("LEFT JOIN dedicated_contacts dc ON dc.kindergarten_id=k.id AND dc.user_id=ct.user_id AND dc.role='teacher'").
		Where("ct.class_id IN ? AND ct.deleted_at IS NULL", classIDs).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	byAssignment := make(map[[2]uint64]assignment, len(rows))
	for _, row := range rows {
		byAssignment[[2]uint64{row.ClassID, row.UserID}] = row
	}
	for i, row := range list {
		if row.User != nil {
			u := *row.User // Preload may reuse a single User across multiple classes.
			a := byAssignment[[2]uint64{row.ClassID, row.UserID}]
			u.Phone, u.Nickname, u.Avatar = a.Phone, a.Nickname, a.Avatar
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

func lockClassGarden(tx *gorm.DB, kindergartenID uint64) (*domain.Kindergarten, error) {
	var kg domain.Kindergarten
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("id=?", kindergartenID).Take(&kg).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errors.New("NOT_FOUND")
	}
	return &kg, err
}

// LockClassIDs must run inside the transaction holding the garden lock.
// A repeatable-read snapshot can still contain a class deleted by another request.
func LockClassIDs(tx *gorm.DB, kindergartenID uint64, classIDs []uint64) error {
	if len(classIDs) == 0 {
		return nil
	}
	var current []uint64
	if err := tx.Model(&domain.Class{}).Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("kindergarten_id=? AND id IN ?", kindergartenID, classIDs).
		Order("id").Pluck("id", &current).Error; err != nil {
		return err
	}
	if len(current) != len(classIDs) {
		return errors.New("CLASS_NOT_FOUND")
	}
	return nil
}

// Match the roster writers' lock order. A preflight read cannot establish
// ownership or prevent a concurrent delete between validation and mutation.
func lockClassForChange(tx *gorm.DB, kindergartenID, classID uint64) (*domain.Kindergarten, error) {
	kg, err := lockClassGarden(tx, kindergartenID)
	if err != nil {
		return nil, err
	}
	err = tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id=? AND kindergarten_id=?", classID, kg.ID).Take(&domain.Class{}).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errors.New("NOT_FOUND")
	}
	return kg, err
}

func (r *ClassRepo) replaceClassTeachersTx(tx *gorm.DB, kg *domain.Kindergarten, classID uint64, teachers []domain.ClassTeacher) error {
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
	if len(next) > 0 {
		ids := slices.Sorted(maps.Keys(next))
		roles := tx.Model(&domain.UserRole{}).Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("user_roles.kindergarten_id=? AND user_roles.role='teacher' AND user_roles.user_id IN ?", kg.ID, ids)
		if kg.AppChannel == domain.AppChannelDedicated {
			roles = roles.Joins("JOIN teacher_profiles p ON p.user_id=user_roles.user_id AND p.kindergarten_id=user_roles.kindergarten_id AND p.status=1 AND p.deleted_at IS NULL")
		}
		var valid []uint64
		if err := roles.Order("user_roles.user_id ASC").Pluck("user_roles.user_id", &valid).Error; err != nil {
			return err
		}
		if !slices.Equal(ids, valid) {
			return errors.New("TEACHER_NOT_IN_KINDERGARTEN")
		}
	}
	changed := ChangedTeacherIDs(previous, teachers)
	if len(changed) == 0 {
		return nil
	}
	if kg.AppChannel == domain.AppChannelDedicated {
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

func (r *ClassRepo) ReplaceClassTeachers(ctx context.Context, kindergartenID, classID uint64, teachers []domain.ClassTeacher) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		kg, err := lockClassForChange(tx, kindergartenID, classID)
		if err != nil {
			return err
		}
		return r.replaceClassTeachersTx(tx, kg, classID, teachers)
	})
}

func (r *ClassRepo) UpdateClassWithTeachers(ctx context.Context, c *domain.Class, teachers []domain.ClassTeacher) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		kg, err := lockClassForChange(tx, c.KindergartenID, c.ID)
		if err != nil {
			return err
		}
		// Never save a stale class snapshot or let Save upsert a deleted row.
		if err := tx.Model(c).Where("kindergarten_id=?", kg.ID).
			Select("name", "grade", "capacity", "updated_at").Updates(c).Error; err != nil {
			return err
		}
		return r.replaceClassTeachersTx(tx, kg, c.ID, teachers)
	})
}

func (r *ClassRepo) DeleteClassWithTeachers(ctx context.Context, kindergartenID, classID uint64) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		kg, err := lockClassForChange(tx, kindergartenID, classID)
		if err != nil {
			return err
		}
		// A deleted class cannot prove a retained child's garden. Keep the
		// class and assignments intact until the same window used at login
		// closes. Check locked rows, not the list's active student count.
		q := tx.Model(&domain.Student{}).Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("kindergarten_id=? AND class_id=?", kg.ID, classID)
		if kg.AppChannel == domain.AppChannelDedicated {
			q = q.Where("status IN (0,1,2)")
		} else {
			q = q.Where("status=1").Limit(1)
		}
		var students []domain.Student
		if err := q.Select("status", "status_changed_at").Order("id").Find(&students).Error; err != nil {
			return err
		}
		now, retained := tx.NowFunc(), false
		for i := range students {
			if students[i].Status == 1 {
				return errors.New("CLASS_NOT_EMPTY")
			}
			retained = retained || students[i].RetainsClassAlbum(now)
		}
		if retained {
			return errors.New("CLASS_ALBUM_RETAINED")
		}
		if err := r.replaceClassTeachersTx(tx, kg, classID, nil); err != nil {
			return err
		}
		return tx.Where("id=? AND kindergarten_id=?", classID, kg.ID).Delete(&domain.Class{}).Error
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
		if err := LockClassIDs(tx, kg.ID, []uint64{fromClassID, toClassID}); err != nil {
			return err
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
		kg, err := lockClassGarden(tx, class.KindergartenID)
		if err != nil {
			return err
		}
		if err := tx.Create(class).Error; err != nil {
			return err
		}
		return r.replaceClassTeachersTx(tx, kg, class.ID, teachers)
	})
}
