package repository

import (
	"context"
	"errors"
	"strings"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
)

type HealthCheckRepo struct {
	db        *gorm.DB
	teacherID *uint64
}

// ForTeacher returns a request-local view. Never put a teacher on the shared repository.
func (r *HealthCheckRepo) ForTeacher(uid uint64) *HealthCheckRepo {
	return &HealthCheckRepo{db: r.db, teacherID: &uid}
}

// checkScope also excludes a former student's record after a transfer.
func (r *HealthCheckRepo) checkScope(q *gorm.DB) *gorm.DB {
	if r.teacherID == nil {
		return q
	}
	return q.Where(`EXISTS (SELECT 1 FROM class_teachers ct
 JOIN classes c ON c.id=ct.class_id AND c.kindergarten_id=morning_health_checks.kindergarten_id
 AND c.status=1 AND c.deleted_at IS NULL
 JOIN students s ON s.id=morning_health_checks.student_id AND s.class_id=c.id
 AND s.kindergarten_id=c.kindergarten_id AND s.status=1 AND s.deleted_at IS NULL
 WHERE ct.class_id=morning_health_checks.class_id AND ct.user_id=? AND ct.status=1 AND ct.deleted_at IS NULL)`, *r.teacherID)
}

func NewHealthCheckRepo(db *gorm.DB) *HealthCheckRepo {
	return &HealthCheckRepo{db: db}
}

// ==================== Queue ====================

// HealthCheckQueueRow 晨检队列行（待检 + 已完成）
type HealthCheckQueueRow struct {
	ID             uint64 `gorm:"column:id"`
	PickupRecordID uint64 `gorm:"column:pickup_record_id"`
	StudentID      uint64 `gorm:"column:student_id"`
	StudentName    string `gorm:"column:student_name"`
	ClassName      string `gorm:"column:class_name"`
	ClassID        uint64 `gorm:"column:class_id"`
	CheckStatus    int8   `gorm:"column:check_status"`
	OverallStatus  int8   `gorm:"column:overall_status"`
	PickupTime     string `gorm:"column:pickup_time"`
	Avatar         string `gorm:"column:avatar"`
}

func assignedHealthQueue(lock bool) string {
	condition := `s.status=1 AND c.status=1 AND EXISTS (
 SELECT 1 FROM class_teachers ct WHERE ct.class_id=pr.class_id
 AND ct.user_id=? AND ct.status=1 AND ct.deleted_at IS NULL`
	// 外层的共享锁不会锁住 EXISTS 子查询中的任教关系。
	if lock {
		condition += " FOR SHARE"
	}
	return condition + ")"
}

func (r *HealthCheckRepo) queue(ctx context.Context, kgID uint64, classID *uint64, date string, lock bool) *gorm.DB {
	// 队列的事实源是当日送入记录；晨检行可能尚未创建，因此必须 LEFT JOIN。
	// 只暴露租户、幼儿、班级都一致的送入行，脏数据不进入可提交队列。
	base := r.db.WithContext(ctx).Table("pickup_records AS pr").
		Joins("INNER JOIN students AS s ON s.id = pr.student_id AND s.kindergarten_id = pr.kindergarten_id AND s.class_id = pr.class_id AND s.deleted_at IS NULL").
		Joins("INNER JOIN classes AS c ON c.id = pr.class_id AND c.kindergarten_id = pr.kindergarten_id AND c.deleted_at IS NULL").
		Joins("LEFT JOIN morning_health_checks AS hc ON hc.pickup_record_id = pr.id AND hc.kindergarten_id = pr.kindergarten_id AND hc.student_id = pr.student_id AND hc.class_id = pr.class_id AND hc.date = pr.date AND hc.deleted_at IS NULL").
		Where("pr.kindergarten_id = ? AND pr.date = ? AND pr.type = ? AND pr.deleted_at IS NULL", kgID, date, domain.PickupTypeDropOff)
	if r.teacherID != nil {
		base = base.Where(assignedHealthQueue(lock), *r.teacherID)
	}
	if classID != nil && *classID > 0 {
		base = base.Where("pr.class_id = ?", *classID)
	}
	if lock {
		base = base.Clauses(clause.Locking{Strength: "SHARE"})
	}
	return base
}

// LockBatchQueue 在保存或重放结果的事务内只复核本批送入记录及关联身份。
func (r *HealthCheckRepo) LockBatchQueue(ctx context.Context, kgID uint64, classID *uint64, date string, pickupIDs []uint64) ([]HealthCheckQueueRow, error) {
	var rows []HealthCheckQueueRow
	err := r.queue(ctx, kgID, classID, date, true).
		Select("COALESCE(hc.id, 0) AS id, pr.id AS pickup_record_id, pr.student_id, pr.class_id").
		Where("pr.id IN ?", pickupIDs).Order("pr.id ASC").Find(&rows).Error
	return rows, err
}

func (r *HealthCheckRepo) ListQueue(ctx context.Context, kgID uint64, classID *uint64, date string) ([]HealthCheckQueueRow, error) {
	base := r.queue(ctx, kgID, classID, date, false)
	var rows []HealthCheckQueueRow
	err := base.Select(`COALESCE(hc.id, 0) AS id, pr.id AS pickup_record_id, pr.student_id,
		s.name AS student_name, c.name AS class_name, pr.class_id,
		COALESCE(hc.check_status, 0) AS check_status,
		COALESCE(hc.overall_status, 0) AS overall_status,
		COALESCE(s.avatar, '') AS avatar,
		DATE_FORMAT(COALESCE(pr.recorded_at, pr.created_at), '%H:%i') AS pickup_time`).
		Order("COALESCE(hc.check_status, 0) ASC, COALESCE(pr.recorded_at, pr.created_at) ASC, pr.id ASC").
		Find(&rows).Error
	return rows, err
}

// ==================== CRUD ====================

func (r *HealthCheckRepo) FindByID(ctx context.Context, kgID, id uint64) (*domain.MorningHealthCheck, error) {
	var row domain.MorningHealthCheck
	err := r.checkScope(r.db.WithContext(ctx)).Where("id = ? AND kindergarten_id = ?", id, kgID).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &row, err
}

func (r *HealthCheckRepo) Create(ctx context.Context, row *domain.MorningHealthCheck) error {
	return r.db.WithContext(ctx).Create(row).Error
}

// SkipPending must not replace a conclusion committed since the queue was loaded.
func (r *HealthCheckRepo) SkipPending(ctx context.Context, row *domain.MorningHealthCheck) error {
	return r.db.WithContext(ctx).Model(&domain.MorningHealthCheck{}).
		Where("id=? AND kindergarten_id=? AND class_id=? AND student_id=? AND check_status=?",
			row.ID, row.KindergartenID, row.ClassID, row.StudentID, domain.HealthCheckPending).
		Update("check_status", domain.HealthCheckSkipped).Error
}

// FindByPickupRecordIDUnscoped 同时看见软删行，用于提交前识别唯一键冲突与脏数据。
func (r *HealthCheckRepo) FindByPickupRecordIDUnscoped(ctx context.Context, pickupRecordID uint64) (*domain.MorningHealthCheck, error) {
	var row domain.MorningHealthCheck
	err := r.db.WithContext(ctx).Unscoped().Where("pickup_record_id = ?", pickupRecordID).First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &row, err
}

func (r *HealthCheckRepo) FindBatchByKey(ctx context.Context, kgID, operatorID uint64, key string) (*domain.HealthCheckBatch, error) {
	var row domain.HealthCheckBatch
	err := r.db.WithContext(ctx).
		Where("kindergarten_id = ? AND operator_id = ? AND idempotency_key = ?", kgID, operatorID, key).
		First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	return &row, err
}

func (r *HealthCheckRepo) CreateBatch(ctx context.Context, row *domain.HealthCheckBatch) error {
	return r.db.WithContext(ctx).Create(row).Error
}

// ==================== Media ====================

func (r *HealthCheckRepo) CreateMedia(ctx context.Context, m *domain.HealthCheckMedia) error {
	return r.db.WithContext(ctx).Create(m).Error
}

func (r *HealthCheckRepo) ListMediaByCheckID(ctx context.Context, checkID uint64) ([]domain.HealthCheckMedia, error) {
	var rows []domain.HealthCheckMedia
	err := r.db.WithContext(ctx).Where("check_id = ?", checkID).Order("id ASC").Find(&rows).Error
	return rows, err
}

// ==================== Stats ====================

type HealthCheckStatsRow struct {
	ClassID   uint64 `gorm:"column:class_id"`
	ClassName string `gorm:"column:class_name"`
	Total     int64  `gorm:"column:total"`
	Pending   int64  `gorm:"column:pending"`
	Completed int64  `gorm:"column:completed"`
	Healthy   int64  `gorm:"column:healthy"`
	Observe   int64  `gorm:"column:observe"`
	Reject    int64  `gorm:"column:reject"`
}

func (r *HealthCheckRepo) StatsByDate(ctx context.Context, kgID uint64, date string) ([]HealthCheckStatsRow, error) {
	var rows []HealthCheckStatsRow
	filter := ""
	args := []any{kgID, date, domain.PickupTypeDropOff}
	if r.teacherID != nil {
		filter = " AND " + assignedHealthQueue(false)
		args = append(args, *r.teacherID)
	}
	err := r.db.WithContext(ctx).Raw(`
	SELECT pr.class_id, c.name AS class_name,
		COUNT(*) AS total,
		SUM(CASE WHEN COALESCE(hc.check_status, 0) = 0 THEN 1 ELSE 0 END) AS pending,
		SUM(CASE WHEN hc.check_status = 1 THEN 1 ELSE 0 END) AS completed,
		SUM(CASE WHEN hc.check_status = 1 AND hc.overall_status = 0 THEN 1 ELSE 0 END) AS healthy,
		SUM(CASE WHEN hc.check_status = 1 AND hc.overall_status = 1 THEN 1 ELSE 0 END) AS observe,
		SUM(CASE WHEN hc.check_status = 1 AND hc.overall_status = 2 THEN 1 ELSE 0 END) AS reject
	FROM pickup_records pr
	INNER JOIN students s ON s.id = pr.student_id AND s.kindergarten_id = pr.kindergarten_id AND s.class_id = pr.class_id AND s.deleted_at IS NULL
	INNER JOIN classes c ON c.id = pr.class_id AND c.kindergarten_id = pr.kindergarten_id AND c.deleted_at IS NULL
	LEFT JOIN morning_health_checks hc ON hc.pickup_record_id = pr.id AND hc.kindergarten_id = pr.kindergarten_id AND hc.student_id = pr.student_id AND hc.class_id = pr.class_id AND hc.date = pr.date AND hc.deleted_at IS NULL
	WHERE pr.kindergarten_id = ? AND pr.date = ? AND pr.type = ? AND pr.deleted_at IS NULL`+filter+`
	GROUP BY pr.class_id, c.name
	ORDER BY c.name`, args...).Scan(&rows).Error
	return rows, err
}

type SymptomCount struct {
	Tag   string `gorm:"column:tag"`
	Count int64  `gorm:"column:cnt"`
}

func (r *HealthCheckRepo) SymptomRanking(ctx context.Context, kgID uint64, date string) ([]SymptomCount, error) {
	var tags []string
	q := r.checkScope(r.db.WithContext(ctx).Model(&domain.MorningHealthCheck{})).
		Where("kindergarten_id = ? AND date = ? AND symptom_tags != '' AND deleted_at IS NULL", kgID, date)
	if q.Name() == "mysql" {
		// The active-row index covers most checks. Keep the narrower date and garden indexes available to merge.
		selectClause := q.Statement.Clauses["SELECT"]
		selectClause.AfterNameExpression = clause.Expr{SQL: "/*+ NO_INDEX_MERGE(morning_health_checks idx_morning_health_checks_deleted_at) */"}
		q.Statement.Clauses["SELECT"] = selectClause
	}
	err := q.Pluck("symptom_tags", &tags).Error
	if err != nil {
		return nil, err
	}
	m := make(map[string]int64)
	for _, t := range tags {
		for _, tag := range strings.Split(t, ",") {
			tag = strings.TrimSpace(tag)
			if tag != "" {
				m[tag]++
			}
		}
	}
	var out []SymptomCount
	for k, v := range m {
		out = append(out, SymptomCount{Tag: k, Count: v})
	}
	return out, nil
}
