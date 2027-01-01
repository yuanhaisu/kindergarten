package repository

import (
	"context"
	"errors"
	"strings"

	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
)

// ErrDuplicatePublicCode 表示园所公开码已被占用（MySQL 1062）。
// 入口服务据此换一个候选码重试。
var ErrDuplicatePublicCode = errors.New("园所公开码已存在")

type KindergartenRepo struct {
	db *gorm.DB
}

func NewKindergartenRepo(db *gorm.DB) *KindergartenRepo {
	return &KindergartenRepo{db: db}
}

func (r *KindergartenRepo) Create(ctx context.Context, kg *domain.Kindergarten) error {
	return r.db.WithContext(ctx).Create(kg).Error
}

func (r *KindergartenRepo) Count(ctx context.Context) (int64, error) {
	var count int64
	err := r.db.WithContext(ctx).Model(&domain.Kindergarten{}).Count(&count).Error
	return count, err
}

func (r *KindergartenRepo) FindByID(ctx context.Context, id uint64) (*domain.Kindergarten, error) {
	var k domain.Kindergarten
	err := r.db.WithContext(ctx).First(&k, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &k, err
}

func (r *KindergartenRepo) UpdateByID(ctx context.Context, id uint64, cols map[string]any) error {
	return r.UpdateByIDTx(ctx, r.db, id, cols)
}

// UpdateByIDTx 与平台审计等写入共用事务（design D6）。
func (r *KindergartenRepo) UpdateByIDTx(ctx context.Context, tx *gorm.DB, id uint64, cols map[string]any) error {
	if len(cols) == 0 {
		return nil
	}
	return tx.WithContext(ctx).Model(&domain.Kindergarten{}).Where("id = ?", id).Updates(cols).Error
}

// List 平台侧园所列表：显式跨租户，按关键字与状态过滤。
func (r *KindergartenRepo) List(ctx context.Context, page, pageSize int, keyword, status string) ([]domain.Kindergarten, int64, error) {
	if page <= 0 {
		page = 1
	}
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 100 {
		pageSize = 100
	}
	q := r.db.WithContext(ctx).Model(&domain.Kindergarten{})
	if keyword != "" {
		like := "%" + keyword + "%"
		q = q.Where("name LIKE ? OR principal LIKE ?", like, like)
	}
	if status != "" {
		q = q.Where("status = ?", status)
	}
	var total int64
	if err := q.Count(&total).Error; err != nil {
		return nil, 0, err
	}
	var list []domain.Kindergarten
	err := q.Order("id DESC").Offset((page - 1) * pageSize).Limit(pageSize).Find(&list).Error
	return list, total, err
}

// FindByIDs 批量取园所，供列表接口回填料名称时避免 N+1。
func (r *KindergartenRepo) FindByIDs(ctx context.Context, ids []uint64) ([]domain.Kindergarten, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	var list []domain.Kindergarten
	err := r.db.WithContext(ctx).Where("id IN ?", ids).Find(&list).Error
	return list, err
}

// ListByStatus 返回指定状态的未删除园所。平台看板需要园所 ID 与名称，
// 一次取回避免逐所查询。
func (r *KindergartenRepo) ListByStatus(ctx context.Context, status string) ([]domain.Kindergarten, error) {
	var list []domain.Kindergarten
	err := r.db.WithContext(ctx).Where("status = ?", status).Find(&list).Error
	return list, err
}

// FindByPublicCode 按园所公开入口码查找未删除的园所。
// 软删园所由 GORM 的软删作用域排除；空码直接返回 nil，避免匹配到未生成码的行。
func (r *KindergartenRepo) FindByPublicCode(ctx context.Context, code string) (*domain.Kindergarten, error) {
	code = strings.TrimSpace(code)
	if code == "" {
		return nil, nil
	}
	var k domain.Kindergarten
	err := r.db.WithContext(ctx).Where("public_code = ?", code).First(&k).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &k, nil
}

// PublicCodeExists 报告公开码是否已被任何园所占用（含软删）。
// 唯一索引覆盖软删行（码不复用），生成候选时用本方法而不是 FindByPublicCode，
// 否则会拿到一个「查不到但插不进去」的码。
func (r *KindergartenRepo) PublicCodeExists(ctx context.Context, code string) (bool, error) {
	code = strings.TrimSpace(code)
	if code == "" {
		return false, nil
	}
	var n int64
	err := r.db.WithContext(ctx).Unscoped().Model(&domain.Kindergarten{}).
		Where("public_code = ?", code).Count(&n).Error
	if err != nil {
		return false, err
	}
	return n > 0, nil
}

// ListMissingPublicCode 返回尚未分配公开码的未删除园所（存量回填用）。
func (r *KindergartenRepo) ListMissingPublicCode(ctx context.Context) ([]domain.Kindergarten, error) {
	var list []domain.Kindergarten
	err := r.db.WithContext(ctx).Where("public_code = ?", "").Order("id").Find(&list).Error
	return list, err
}

// SetPublicCodeIfEmpty 仅在园所尚未有码时写入，返回是否真的写入。
// 并发回填时后到者得到 false，不会覆盖先到的码；撞唯一键返回 ErrDuplicatePublicCode。
func (r *KindergartenRepo) SetPublicCodeIfEmpty(ctx context.Context, id uint64, code string) (bool, error) {
	res := r.db.WithContext(ctx).Model(&domain.Kindergarten{}).
		Where("id = ? AND public_code = ?", id, "").
		Update("public_code", code)
	if res.Error != nil {
		if IsDuplicateKey(res.Error) {
			return false, ErrDuplicatePublicCode
		}
		return false, res.Error
	}
	return res.RowsAffected > 0, nil
}

// CountStudents 返回在园幼儿数，用于订单档位核定、超档提示与平台列表。
// 口径：status = 1（在读）且未删除；待入学(0)、毕业(2)、退学(3) 不计入。
func (r *KindergartenRepo) CountStudents(ctx context.Context, kindergartenID uint64) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Table("students").
		Where("kindergarten_id = ? AND status = ? AND deleted_at IS NULL", kindergartenID, 1).
		Count(&n).Error
	return n, err
}

// CountStudentsByKindergartenIDs uses the same enrollment scope as CountStudents.
func (r *KindergartenRepo) CountStudentsByKindergartenIDs(ctx context.Context, ids []uint64) (map[uint64]int64, error) {
	counts := make(map[uint64]int64, len(ids))
	if len(ids) == 0 {
		return counts, nil
	}
	var rows []struct {
		KindergartenID uint64
		StudentCount   int64
	}
	err := r.db.WithContext(ctx).Table("students").
		Select("kindergarten_id, COUNT(*) AS student_count").
		Where("kindergarten_id IN ? AND status = ? AND deleted_at IS NULL", ids, 1).
		Group("kindergarten_id").Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		counts[row.KindergartenID] = row.StudentCount
	}
	return counts, nil
}
