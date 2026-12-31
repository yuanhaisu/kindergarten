package repository

import (
	"context"
	"database/sql"
	"errors"
	"sort"
	"strings"
	"time"

	mysqldrv "github.com/go-sql-driver/mysql"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/pkg/pagination"
)

// TaskPeriodEvents 只读取当前页本期提交的精确版本，不读取历史内容或回应快照。
func TaskPeriodEvents(ctx context.Context, tx *gorm.DB, kindergartenID, studentID uint64, versions [][]any) (map[uint64]string, error) {
	events := make(map[uint64]string, len(versions))
	if len(versions) == 0 {
		return events, nil
	}
	var rows []domain.TaskCheckInRevision
	err := tx.WithContext(ctx).Select("task_id", "event_type").
		Where("kindergarten_id = ? AND student_id = ?", kindergartenID, studentID).
		Where("(task_id, check_in_id, version) IN ?", versions).Find(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		events[row.TaskID] = row.EventType
	}
	return events, nil
}

type TaskRepo struct {
	db *gorm.DB
}

func NewTaskRepo(db *gorm.DB) *TaskRepo {
	return &TaskRepo{db: db}
}

// TaskListRow 管理端任务列表 JOIN 行。
type TaskListRow struct {
	ID                  uint64    `gorm:"column:id"`
	ClassID             uint64    `gorm:"column:class_id"`
	ClassName           string    `gorm:"column:class_name"`
	Title               string    `gorm:"column:title"`
	Requirements        string    `gorm:"column:requirements"`
	LearningLink        string    `gorm:"column:learning_link"`
	TargetStudentID     uint64    `gorm:"column:target_student_id"`
	Frequency           string    `gorm:"column:frequency"`
	StartDate           time.Time `gorm:"column:start_date"`
	EndDate             time.Time `gorm:"column:end_date"`
	Status              int8      `gorm:"column:status"`
	AllowPublic         bool      `gorm:"column:allow_public"`
	AllowLateSubmission bool      `gorm:"column:allow_late_submission"`
	RecognitionRitual   string    `gorm:"column:recognition_ritual"`
	StarScope           string    `gorm:"column:star_scope"`
	StarGoal            int       `gorm:"column:star_goal"`
	ActivityID          string    `gorm:"column:activity_id"`
	CreatorID           uint64    `gorm:"column:creator_id"`
	CreatorNick         string    `gorm:"column:creator_nick"`
	CreatedAt           time.Time `gorm:"column:created_at"`
}

func (r *TaskRepo) baseListQuery(kindergartenID uint64, classID *uint64, status *int8, today string) *gorm.DB {
	q := r.db.Table("parent_tasks AS pt").
		Joins("INNER JOIN classes AS c ON c.id = pt.class_id AND c.deleted_at IS NULL").
		Joins("INNER JOIN users AS u ON u.id = pt.creator_id AND u.deleted_at IS NULL").
		Where("pt.kindergarten_id = ? AND pt.deleted_at IS NULL", kindergartenID)
	if classID != nil && *classID > 0 {
		q = q.Where("pt.class_id = ?", *classID)
	}
	if status != nil {
		switch *status {
		case 1:
			q = q.Where("pt.status = 1 AND (pt.allow_late_submission = 1 OR pt.end_date >= ?)", today)
		case 0:
			q = q.Where("(pt.status = 0 OR (pt.allow_late_submission = 0 AND pt.end_date < ?))", today)
		default:
			q = q.Where("1 = 0")
		}
	}
	return q
}

func (r *TaskRepo) ListTasks(
	ctx context.Context,
	kindergartenID uint64,
	classID *uint64,
	status *int8,
	today string, offset, limit int,
) ([]TaskListRow, int64, error) {
	base := r.baseListQuery(kindergartenID, classID, status, today)
	var total int64
	if err := base.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	sel := base.Session(&gorm.Session{}).
		Select(`pt.id, pt.class_id, c.name AS class_name, pt.title, pt.requirements, pt.learning_link,
			pt.target_student_id, pt.frequency,
			pt.start_date, pt.end_date, pt.status, pt.allow_public, pt.allow_late_submission,
			pt.recognition_ritual, pt.star_scope, pt.star_goal, pt.activity_id,
			pt.creator_id, ` + RosterNicknameSQL("u", "pt.kindergarten_id", "") + ` AS creator_nick, pt.created_at`).
		Order("pt.created_at DESC, pt.id DESC").
		Offset(offset).Limit(limit)
	var rows []TaskListRow
	err := sel.Scan(&rows).Error
	return rows, total, err
}

type TaskActivityEditRow struct {
	domain.ParentTask `gorm:"embedded"`
	ClassName         string
	HasSubmissions    bool
}

// ListActivityEditRows 同时读取活动成员、表单初值和提交锁定依据。
func (r *TaskRepo) ListActivityEditRows(ctx context.Context, kindergartenID uint64, activityID string) ([]TaskActivityEditRow, error) {
	var rows []TaskActivityEditRow
	err := r.db.WithContext(ctx).Table("parent_tasks AS pt").
		Select(`pt.id, pt.class_id, pt.title, pt.description, pt.requirements, pt.learning_link,
			pt.frequency, pt.start_date, pt.end_date, pt.status, pt.allow_public,
			pt.allow_late_submission, pt.recognition_ritual, pt.star_scope, pt.star_goal,
			COALESCE(c.name, '') AS class_name,
			EXISTS (SELECT 1 FROM task_check_ins AS ci
				WHERE ci.task_id = pt.id AND ci.withdrawn_at IS NULL AND ci.deleted_at IS NULL) AS has_submissions`).
		Joins("LEFT JOIN classes AS c ON c.id = pt.class_id AND c.kindergarten_id = pt.kindergarten_id AND c.deleted_at IS NULL").
		Where("pt.kindergarten_id = ? AND pt.activity_id = ? AND pt.deleted_at IS NULL", kindergartenID, activityID).
		Order("pt.created_at DESC, pt.id DESC").Scan(&rows).Error
	return rows, err
}

func (r *TaskRepo) FindTaskByID(ctx context.Context, kindergartenID, taskID uint64) (*domain.ParentTask, error) {
	var t domain.ParentTask
	err := r.db.WithContext(ctx).
		Preload("Class").
		Preload("Creator", businessCreator(kindergartenID)).
		Where("kindergarten_id = ? AND id = ? AND deleted_at IS NULL", kindergartenID, taskID).
		First(&t).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &t, nil
}

func (r *TaskRepo) SoftDeleteTask(ctx context.Context, kindergartenID, taskID uint64) (int64, error) {
	res := r.db.WithContext(ctx).
		Where("kindergarten_id = ? AND id = ? AND deleted_at IS NULL", kindergartenID, taskID).
		Delete(&domain.ParentTask{})
	return res.RowsAffected, res.Error
}

// CountCurrentCheckins 在同一快照计算提交数和已回应数，撤回只保留历史。
func (r *TaskRepo) CountCurrentCheckins(ctx context.Context, taskID uint64) (int64, int64, error) {
	var counts struct{ Submitted, Responded int64 }
	err := r.db.WithContext(ctx).Model(&domain.TaskCheckIn{}).
		Select("COUNT(*) AS submitted, COUNT(CASE WHEN response_id <> 0 THEN 1 END) AS responded").
		Where("task_id = ? AND withdrawn_at IS NULL", taskID).
		Scan(&counts).Error
	return counts.Submitted, counts.Responded, err
}

// CountActiveStudentsInClass 在读学生数（status=1）。
func (r *TaskRepo) CountActiveStudentsInClass(ctx context.Context, kindergartenID, classID uint64) (int64, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.Student{}).
		Where("kindergarten_id = ? AND class_id = ? AND deleted_at IS NULL AND status = ?", kindergartenID, classID, 1).
		Count(&n).Error
	return n, err
}

// CountParticipatingStudents 该任务下至少有一条提交、且仍在任务目标范围内的学生数。
//
// 与统计的 participation_rate 同口径：个体任务只看目标孩子是否提交，
// 班级任务只算「当前仍在读且仍在该班」的孩子——已转班/已删除的提交不能
// 让参与率超过 100%。
func (r *TaskRepo) CountParticipatingStudents(ctx context.Context, kindergartenID uint64, task *domain.ParentTask) (int64, error) {
	var n int64
	if task.TargetStudentID > 0 {
		// 个体任务的分母恒为 1，分子必须按学生去重：每日任务同一孩子提交多次时
		// 数行会给 2/1（目前只靠比率封顶掩盖，原始计数就已经错了）。
		err := r.db.WithContext(ctx).Table("task_check_ins AS c").
			Where("c.task_id = ? AND c.deleted_at IS NULL AND c.withdrawn_at IS NULL AND c.student_id = ?", task.ID, task.TargetStudentID).
			Distinct("c.student_id").
			Count(&n).Error
		return n, err
	}
	err := r.db.WithContext(ctx).Table("task_check_ins AS c").
		Joins("INNER JOIN students AS s ON s.id = c.student_id AND s.deleted_at IS NULL AND s.status = 1").
		Where("c.task_id = ? AND c.deleted_at IS NULL AND c.withdrawn_at IS NULL AND s.kindergarten_id = ? AND s.class_id = ?",
			task.ID, kindergartenID, task.ClassID).
		Distinct("c.student_id").
		Count(&n).Error
	return n, err
}

// CountUnsubmittedStudents 按当前任务目标范围统计没有有效提交的孩子。
// 撤回只保留历史，不算当前提交；转班/离班孩子不在当前班级分母里。
func (r *TaskRepo) CountUnsubmittedStudents(ctx context.Context, kindergartenID uint64, task *domain.ParentTask) (int64, error) {
	if task.TargetStudentID > 0 {
		var active int64
		if err := r.db.WithContext(ctx).Model(&domain.Student{}).
			Where("id = ? AND kindergarten_id = ? AND class_id = ? AND deleted_at IS NULL AND status = ?",
				task.TargetStudentID, kindergartenID, task.ClassID, 1).
			Count(&active).Error; err != nil {
			return 0, err
		}
		if active == 0 {
			return 0, nil
		}
		var submitted int64
		if err := r.db.WithContext(ctx).Model(&domain.TaskCheckIn{}).
			Where("task_id = ? AND student_id = ? AND deleted_at IS NULL AND withdrawn_at IS NULL", task.ID, task.TargetStudentID).
			Count(&submitted).Error; err != nil {
			return 0, err
		}
		if submitted > 0 {
			return 0, nil
		}
		return 1, nil
	}
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.Student{}).
		Where("kindergarten_id = ? AND class_id = ? AND deleted_at IS NULL AND status = ?", kindergartenID, task.ClassID, 1).
		Where("NOT EXISTS (SELECT 1 FROM task_check_ins c WHERE c.task_id = ? AND c.student_id = students.id AND c.deleted_at IS NULL AND c.withdrawn_at IS NULL)", task.ID).
		Count(&n).Error
	return n, err
}

func (r *TaskRepo) ClassBelongsToKindergarten(ctx context.Context, kindergartenID, classID uint64) (bool, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.Class{}).
		Where("id = ? AND kindergarten_id = ? AND deleted_at IS NULL", classID, kindergartenID).
		Count(&n).Error
	return n > 0, err
}

func (r *TaskRepo) CreateTask(ctx context.Context, t *domain.ParentTask) error {
	return r.db.WithContext(ctx).Create(t).Error
}

func (r *TaskRepo) UpdateTask(ctx context.Context, kindergartenID, taskID uint64, updates map[string]interface{}) (int64, error) {
	res := r.db.WithContext(ctx).Model(&domain.ParentTask{}).
		Where("kindergarten_id = ? AND id = ? AND deleted_at IS NULL", kindergartenID, taskID).
		Updates(updates)
	return res.RowsAffected, res.Error
}

// TaskOverlapRow 与日期区间有交集的任务（统计用）。
type TaskOverlapRow struct {
	ID                  uint64 `gorm:"column:id"`
	ClassID             uint64 `gorm:"column:class_id"`
	ClassName           string `gorm:"column:class_name"`
	Title               string `gorm:"column:title"`
	ActivityID          string `gorm:"column:activity_id"`
	TargetStudentID     uint64 `gorm:"column:target_student_id"`
	EndDate             time.Time
	AllowLateSubmission bool
	Status              int8 `gorm:"column:status"`
}

func (r *TaskRepo) tasksOverlappingRange(ctx context.Context, kindergartenID uint64, start, end time.Time) *gorm.DB {
	return r.db.WithContext(ctx).Table("parent_tasks AS pt").
		Joins("INNER JOIN classes AS c ON c.id = pt.class_id AND c.deleted_at IS NULL").
		Where("pt.kindergarten_id = ? AND pt.deleted_at IS NULL", kindergartenID).
		Where("pt.start_date <= ? AND pt.end_date >= ?", end, start)
}

func (r *TaskRepo) ListTasksOverlappingRange(
	ctx context.Context,
	kindergartenID uint64,
	rangeStart, rangeEnd time.Time,
) ([]TaskOverlapRow, error) {
	var rows []TaskOverlapRow
	err := r.tasksOverlappingRange(ctx, kindergartenID, rangeStart, rangeEnd).
		Select(`pt.id, pt.class_id, c.name AS class_name, pt.title, pt.activity_id,
			pt.target_student_id, pt.end_date, pt.allow_late_submission, pt.status`).
		Order("pt.id ASC").
		Scan(&rows).Error
	return rows, err
}

// TaskStatsCheckinRow 是统计区间内当前有效提交的字段。
type TaskStatsCheckinRow struct {
	TaskID     uint64
	StudentID  uint64
	ResponseID uint64
	CreatedAt  time.Time
}

func (r *TaskRepo) taskStatsCheckinsInRange(ctx context.Context, start, end time.Time) *gorm.DB {
	return r.db.WithContext(ctx).Table("task_check_ins").
		Where("deleted_at IS NULL AND withdrawn_at IS NULL").
		Where("date >= ? AND date <= ?", start, end)
}

func (r *TaskRepo) ListTaskStatsCheckins(ctx context.Context, taskIDs []uint64, start, end time.Time) ([]*TaskStatsCheckinRow, error) {
	var rows []*TaskStatsCheckinRow
	err := r.taskStatsCheckinsInRange(ctx, start, end).
		Select("task_id, student_id, response_id, created_at").
		Where("task_id IN ?", taskIDs).
		Scan(&rows).Error
	return rows, err
}

func (r *TaskRepo) CountTaskStatsPending(ctx context.Context, kindergartenID uint64, start, end time.Time) (int64, error) {
	taskIDs := r.tasksOverlappingRange(ctx, kindergartenID, start, end).Select("pt.id")
	var count int64
	// 完整统计读入 uint64，历史 NULL 与 0 都表示没有主回应。
	err := r.taskStatsCheckinsInRange(ctx, start, end).
		Where("task_id IN (?)", taskIDs).
		Where("(response_id = 0 OR response_id IS NULL)").
		Count(&count).Error
	return count, err
}

// AppendTaskCheckInRevision 只追加历史；唯一键冲突时忽略，调用方可用 inserted
// 判断本次是否真正写入。传入的 db 必须是业务事务，确保与当前提交同进同退。
func AppendTaskCheckInRevision(ctx context.Context, db *gorm.DB, revision *domain.TaskCheckInRevision) (bool, error) {
	if revision == nil || revision.KindergartenID == 0 || revision.TaskID == 0 ||
		revision.CheckInID == 0 || revision.StudentID == 0 || revision.Version == 0 ||
		revision.ActorUserID == 0 || revision.EventAt.IsZero() {
		return false, errors.New("task checkin revision identity, version, actor and event_at are required")
	}
	switch revision.EventType {
	case domain.TaskCheckInRevisionSubmitted, domain.TaskCheckInRevisionResubmitted:
		if revision.ResponseID != 0 || revision.ResponseSnapshot != nil || len(revision.SupplementsSnapshot) != 0 {
			return false, errors.New("submitted/resubmitted revision must not carry an old response snapshot")
		}
	case domain.TaskCheckInRevisionModified, domain.TaskCheckInRevisionWithdrawn:
		if revision.ResponseID > 0 && (revision.ResponseSnapshot == nil || revision.SupplementsSnapshot == nil) {
			return false, errors.New("modified/withdrawn revision must snapshot the removed response and supplements")
		}
		if revision.ResponseID == 0 && (revision.ResponseSnapshot != nil || len(revision.SupplementsSnapshot) != 0) {
			return false, errors.New("revision snapshot requires a removed response id")
		}
	default:
		return false, errors.New("unknown task checkin revision event type")
	}
	res := db.WithContext(ctx).Create(revision)
	if res.Error == nil {
		return res.RowsAffected > 0, nil
	}
	var mysqlErr *mysqldrv.MySQLError
	if errors.As(res.Error, &mysqlErr) && mysqlErr.Number == 1062 &&
		strings.Contains(mysqlErr.Message, "idx_task_checkin_revision_version") {
		return false, nil
	}
	return false, res.Error
}

func (r *TaskRepo) AppendCheckInRevision(ctx context.Context, revision *domain.TaskCheckInRevision) (bool, error) {
	return AppendTaskCheckInRevision(ctx, r.db, revision)
}

// TaskCheckInRevisionFilter 是历史读取的完整租户/资源边界；任何一项为 0 都拒绝查询。
type TaskCheckInRevisionFilter struct {
	KindergartenID uint64
	TaskID         uint64
	CheckInID      uint64
	StudentID      uint64
}

func (r *TaskRepo) ListCheckInRevisions(
	ctx context.Context,
	filter TaskCheckInRevisionFilter,
	query pagination.Query,
) ([]domain.TaskCheckInRevision, int64, error) {
	if filter.KindergartenID == 0 || filter.TaskID == 0 || filter.CheckInID == 0 || filter.StudentID == 0 {
		return nil, 0, errors.New("task checkin revision filter is incomplete")
	}
	query.Normalize()
	var total int64
	var rows []domain.TaskCheckInRevision
	// COUNT 与分页项必须是同一读快照；否则并发追加 revision 会出现 total 与 items 矛盾。
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		base := tx.Model(&domain.TaskCheckInRevision{}).
			Where("kindergarten_id = ? AND task_id = ? AND check_in_id = ? AND student_id = ?",
				filter.KindergartenID, filter.TaskID, filter.CheckInID, filter.StudentID)
		if err := base.Session(&gorm.Session{}).Count(&total).Error; err != nil {
			return err
		}
		return base.Session(&gorm.Session{}).
			Order("version ASC").Offset(query.Offset()).Limit(query.PageSize).Find(&rows).Error
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead})
	if err != nil {
		return nil, 0, err
	}
	return rows, total, nil
}

// ListLatestCheckInRevisions 供详情页返回最近版本摘要；仍使用完整租户/资源边界。
func (r *TaskRepo) ListLatestCheckInRevisions(
	ctx context.Context,
	filter TaskCheckInRevisionFilter,
	limit int,
) ([]domain.TaskCheckInRevision, int64, error) {
	if filter.KindergartenID == 0 || filter.TaskID == 0 || filter.CheckInID == 0 || filter.StudentID == 0 {
		return nil, 0, errors.New("task checkin revision filter is incomplete")
	}
	if limit < 1 {
		limit = 1
	}
	var rows []struct {
		domain.TaskCheckInRevision
		TotalCount int64 `gorm:"column:total_count"`
	}
	// COUNT(*) OVER() 与最近版本同一次查询，避免详情页为 history_total 多打一次 DB。
	err := r.db.WithContext(ctx).Raw(`
		SELECT r.*, COUNT(*) OVER() AS total_count
		FROM task_checkin_revisions AS r
		WHERE r.kindergarten_id = ? AND r.task_id = ? AND r.check_in_id = ? AND r.student_id = ?
		ORDER BY r.version DESC
		LIMIT ?`, filter.KindergartenID, filter.TaskID, filter.CheckInID, filter.StudentID, limit).Scan(&rows).Error
	if err != nil {
		return nil, 0, err
	}
	revisions := make([]domain.TaskCheckInRevision, 0, len(rows))
	for _, row := range rows {
		revisions = append(revisions, row.TaskCheckInRevision)
	}
	if len(rows) == 0 {
		return revisions, 0, nil
	}
	return revisions, rows[0].TotalCount, nil
}

// ListLatestCheckInRevisionsBatch 一次窗口查询取整页提交的最近历史与总数。
// checkinStudents 是已通过任务/园所可见性校验的提交→孩子边界，避免按提交 N+1。
func (r *TaskRepo) ListLatestCheckInRevisionsBatch(
	ctx context.Context,
	kindergartenID, taskID uint64,
	checkinStudents map[uint64]uint64,
	limit int,
) (map[uint64][]domain.TaskCheckInRevision, map[uint64]int64, error) {
	items := make(map[uint64][]domain.TaskCheckInRevision, len(checkinStudents))
	totals := make(map[uint64]int64, len(checkinStudents))
	if kindergartenID == 0 || taskID == 0 || len(checkinStudents) == 0 {
		return items, totals, nil
	}
	if limit < 1 {
		limit = 1
	}
	checkinIDs := make([]uint64, 0, len(checkinStudents))
	for checkinID := range checkinStudents {
		checkinIDs = append(checkinIDs, checkinID)
	}
	sort.Slice(checkinIDs, func(i, j int) bool { return checkinIDs[i] < checkinIDs[j] })
	pairs := make([]string, 0, len(checkinIDs))
	args := []any{kindergartenID, taskID}
	for _, checkinID := range checkinIDs {
		studentID := checkinStudents[checkinID]
		if checkinID == 0 || studentID == 0 {
			return nil, nil, errors.New("task checkin revision batch identity is incomplete")
		}
		pairs = append(pairs, "(?, ?)")
		args = append(args, checkinID, studentID)
	}
	args = append(args, limit)
	var rows []struct {
		domain.TaskCheckInRevision
		TotalCount int64 `gorm:"column:total_count"`
		RowNum     int64 `gorm:"column:row_num"`
	}
	err := r.db.WithContext(ctx).Raw(`
		SELECT * FROM (
			SELECT r.*,
				COUNT(*) OVER(PARTITION BY r.check_in_id) AS total_count,
				ROW_NUMBER() OVER(PARTITION BY r.check_in_id ORDER BY r.version DESC) AS row_num
			FROM task_checkin_revisions AS r
			WHERE r.kindergarten_id = ? AND r.task_id = ? AND r.deleted_at IS NULL
				AND (r.check_in_id, r.student_id) IN (`+strings.Join(pairs, ", ")+`)
		) AS ranked
		WHERE ranked.row_num <= ?
		ORDER BY ranked.check_in_id ASC, ranked.version DESC`, args...).Scan(&rows).Error
	if err != nil {
		return nil, nil, err
	}
	for _, row := range rows {
		items[row.CheckInID] = append(items[row.CheckInID], row.TaskCheckInRevision)
		totals[row.CheckInID] = row.TotalCount
	}
	return items, totals, nil
}
