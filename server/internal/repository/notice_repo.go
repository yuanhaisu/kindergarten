package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
)

type NoticeRepo struct {
	guard  NoticeGuard
	db     *gorm.DB
	family *noticeFamily
}

type noticeFamily struct {
	userID   uint64
	children [][]any
}

// WithBoundFamily narrows this request's candidate classes to the children
// still linked to this parent in their original classes. Never change the
// repository shared by other users, the teacher portal or the scheduler.
func (r *NoticeRepo) WithBoundFamily(userID uint64, students []domain.Student) *NoticeRepo {
	family := &noticeFamily{userID: userID, children: make([][]any, 0, len(students))}
	for _, child := range students {
		family.children = append(family.children, []any{child.ID, child.ClassID})
	}
	scoped := *r
	scoped.family = family
	return &scoped
}

// SubmissionDB exposes the active transaction to the attachment validator.
func (r *NoticeRepo) SubmissionDB() *gorm.DB { return r.db }

// WithTx keeps the caller's scope and guard while binding reads to tx.
func (r *NoticeRepo) WithTx(tx *gorm.DB) *NoticeRepo {
	scoped := *r
	scoped.db = tx
	return &scoped
}

func NewNoticeRepo(db *gorm.DB) *NoticeRepo {
	return &NoticeRepo{db: db}
}

// Filter current guardians before counting or picking a child. A reviewed
// contact awaiting app binding still counts, but reminders require a binding.
const noticeTargetFamilyJoins = `INNER JOIN students s ON s.class_id = t.class_id AND s.kindergarten_id = t.kindergarten_id
` + MessageGuardianJoins

// noticeRecipientJoins keeps dashboard and per-notice audiences aligned.
const noticeRecipientJoins = noticeTargetFamilyJoins + `
LEFT JOIN notice_read_logs rl ON rl.notice_id = t.notice_id AND rl.user_id = sp.user_id AND rl.deleted_at IS NULL`

// NoticeListRow 管理端通知列表行。
// ClassNames 为目标班级名列表（多目标按目标表聚合），不再是单值 class_id/class_name。
type NoticeListRow struct {
	ID          uint64     `gorm:"column:id"`
	Category    string     `gorm:"column:category"`
	Title       string     `gorm:"column:title"`
	ClassNames  []string   `gorm:"-"`
	CreatorID   uint64     `gorm:"column:creator_id"`
	CreatorNick string     `gorm:"column:creator_nick"`
	Status      int8       `gorm:"column:status"`
	PublishedAt *time.Time `gorm:"column:published_at"`
	CreatedAt   time.Time  `gorm:"column:created_at"`
	ReadUsers   int64      `gorm:"column:read_users"`
	ParentTotal int64      `gorm:"column:parent_total"`
}

// noticeTargetParentTotalSQL 目标范围去重家长数——分母的唯一实现，两端统计共用。
// 同一家长有多个孩子在目标范围内只计一人（COUNT(DISTINCT sp.user_id)）。
const noticeTargetParentTotalSQL = `(SELECT COUNT(DISTINCT sp.user_id) FROM notice_targets t
	 ` + noticeTargetFamilyJoins + `
	 WHERE t.notice_id = n.id AND t.kindergarten_id = n.kindergarten_id AND t.deleted_at IS NULL)`

// FilterByTargetHit 把「目标集命中任一给定班级」的 EXISTS 条件挂到 notices 查询上。
// 家长端传孩子班级集、老师端传任教班级集：命中即可见，一条通知只出一行（多孩合并免费获得）。
func (r *NoticeRepo) FilterByTargetHit(q *gorm.DB, classIDs []uint64) *gorm.DB {
	return r.filterByTargetHit(q, classIDs, false)
}

func (r *NoticeRepo) filterByTargetHit(q *gorm.DB, classIDs []uint64, lock bool) *gorm.DB {
	if len(classIDs) == 0 {
		return q.Where("1 = 0")
	}
	if f := r.family; f != nil {
		if f.userID == 0 || len(f.children) == 0 {
			return q.Where("1 = 0")
		}
		// Bind the relation to the same query that selects the notice. The
		// outer FOR UPDATE does not lock rows in a nested query in MySQL.
		condition := `EXISTS (SELECT 1 FROM notice_targets t
			JOIN classes c ON c.id=t.class_id AND c.kindergarten_id=t.kindergarten_id AND c.status=1 AND c.deleted_at IS NULL
			JOIN students st ON st.kindergarten_id=t.kindergarten_id AND st.class_id=c.id AND st.status=1 AND st.deleted_at IS NULL
			JOIN student_parents sp ON sp.student_id=st.id AND sp.user_id=? AND sp.deleted_at IS NULL
			WHERE t.notice_id=notices.id AND t.kindergarten_id=notices.kindergarten_id AND t.deleted_at IS NULL
			AND t.class_id IN ? AND (st.id,st.class_id) IN ?`
		if lock {
			condition += " FOR SHARE"
		}
		return q.Where(condition+")", f.userID, classIDs, f.children)
	}
	return q.Where(`EXISTS (SELECT 1 FROM notice_targets t
		WHERE t.notice_id = notices.id AND t.deleted_at IS NULL AND t.class_id IN ?)`, classIDs)
}

// FilterByTargetHitOrOwnDraft 「目标集命中且非他人草稿」或「本人草稿」。
// 草稿允许没有目标班（D2），只按 EXISTS 过滤会把作者自己的空目标草稿藏掉；
// 有目标班的草稿也不能因此对同班其他老师可见。
func (r *NoticeRepo) FilterByTargetHitOrOwnDraft(q *gorm.DB, classIDs []uint64, userID uint64) *gorm.DB {
	if len(classIDs) == 0 {
		return q.Where("status = ? AND creator_id = ?", domain.NoticeStatusDraft, userID)
	}
	return q.Where(`((EXISTS (SELECT 1 FROM notice_targets t
		WHERE t.notice_id = notices.id AND t.deleted_at IS NULL AND t.class_id IN ?)
		AND (status <> ? OR creator_id = ?))
		OR (status = ? AND creator_id = ?))`,
		classIDs, domain.NoticeStatusDraft, userID, domain.NoticeStatusDraft, userID)
}

// ExistsNoticeTargetHit 单条通知的目标集是否命中任一给定班级。
func (r *NoticeRepo) ExistsNoticeTargetHit(ctx context.Context, noticeID uint64, classIDs []uint64) (bool, error) {
	if len(classIDs) == 0 {
		return false, nil
	}
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.NoticeTarget{}).
		Where("notice_id = ? AND deleted_at IS NULL AND class_id IN ?", noticeID, classIDs).
		Count(&n).Error
	return n > 0, err
}

// ListNoticeTargetClassIDs 通知的目标班级 ID 集。
func (r *NoticeRepo) ListNoticeTargetClassIDs(ctx context.Context, noticeID uint64) ([]uint64, error) {
	var ids []uint64
	err := r.db.WithContext(ctx).Model(&domain.NoticeTarget{}).
		Where("notice_id = ? AND deleted_at IS NULL", noticeID).
		Order("class_id ASC").
		Pluck("class_id", &ids).Error
	return ids, err
}

// ListNoticeEditClassIDs keeps deleted classes in the original selection.
// Scope by notice, then validate every target. Filtering by the redundant
// target tenant first could turn corrupt data into a partial or empty draft.
func (r *NoticeRepo) ListNoticeEditClassIDs(ctx context.Context, kindergartenID, noticeID uint64) ([]uint64, error) {
	var rows []struct {
		ClassID              *uint64
		TargetKindergartenID *uint64
		ClassKindergartenID  *uint64
	}
	err := r.db.WithContext(ctx).Table("notices AS n").
		Select("t.class_id, t.kindergarten_id AS target_kindergarten_id, c.kindergarten_id AS class_kindergarten_id").
		Joins("LEFT JOIN notice_targets AS t ON t.notice_id = n.id AND t.deleted_at IS NULL").
		Joins("LEFT JOIN classes AS c ON c.id = t.class_id").
		Where("n.id = ? AND n.kindergarten_id = ? AND n.deleted_at IS NULL", noticeID, kindergartenID).
		Order("t.class_id ASC").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, gorm.ErrRecordNotFound
	}
	ids := make([]uint64, 0, len(rows))
	for _, row := range rows {
		if row.ClassID == nil { // A draft without any targets.
			continue
		}
		if row.TargetKindergartenID == nil || *row.TargetKindergartenID != kindergartenID ||
			(row.ClassKindergartenID != nil && *row.ClassKindergartenID != kindergartenID) {
			return nil, errors.New("notice target belongs to another kindergarten")
		}
		ids = append(ids, *row.ClassID)
	}
	return ids, nil
}

// ClassNamesByNoticeIDs 批量取通知的目标班级名（按 class_id 升序），供列表聚合。
func (r *NoticeRepo) ClassNamesByNoticeIDs(ctx context.Context, kindergartenID uint64, noticeIDs []uint64) (map[uint64][]string, error) {
	out := make(map[uint64][]string, len(noticeIDs))
	if len(noticeIDs) == 0 {
		return out, nil
	}
	var rows []struct {
		NoticeID uint64 `gorm:"column:notice_id"`
		Name     string `gorm:"column:name"`
	}
	err := r.db.WithContext(ctx).Table("notice_targets AS t").
		Select("t.notice_id, c.name").
		Joins("INNER JOIN classes AS c ON c.id = t.class_id AND c.kindergarten_id = t.kindergarten_id AND c.deleted_at IS NULL").
		Where("t.kindergarten_id = ? AND t.deleted_at IS NULL AND t.notice_id IN ?", kindergartenID, noticeIDs).
		Order("t.class_id ASC").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		out[row.NoticeID] = append(out[row.NoticeID], row.Name)
	}
	return out, nil
}

// NoticeCreatorClass 通知作者在其任教班上的职务，供家长端 byline（班级 · 职务）。
// 只出现在「通知目标班 ∩ 作者任教班」的交集里。
type NoticeCreatorClass struct {
	NoticeID  uint64              `gorm:"column:notice_id"`
	UserID    uint64              `gorm:"column:user_id"`
	ClassName string              `gorm:"column:class_name"`
	Title     domain.TeacherTitle `gorm:"column:title"`
}

// ListNoticeCreatorClasses 批量取「通知目标班 ∩ 作者任教班」的班级与职务，按 notice_id、class_id 升序。
// 调用方取每个 (notice, user) 的第一条即为稳定排序下的归属班；一次查询覆盖整页，避免逐条回查。
func (r *NoticeRepo) ListNoticeCreatorClasses(
	ctx context.Context,
	kindergartenID uint64,
	noticeIDs, userIDs []uint64,
) ([]NoticeCreatorClass, error) {
	if len(noticeIDs) == 0 || len(userIDs) == 0 {
		return nil, nil
	}
	var rows []NoticeCreatorClass
	err := r.db.WithContext(ctx).Table("notice_targets AS t").
		Select("t.notice_id, ct.user_id, c.name AS class_name, ct.title").
		Joins("INNER JOIN class_teachers AS ct ON ct.class_id = t.class_id").
		Joins("INNER JOIN classes AS c ON c.id = t.class_id AND c.kindergarten_id = t.kindergarten_id").
		Where(`t.kindergarten_id = ? AND t.notice_id IN ? AND t.deleted_at IS NULL
			AND ct.deleted_at IS NULL AND c.deleted_at IS NULL AND ct.user_id IN ?`,
			kindergartenID, noticeIDs, userIDs).
		Order("t.notice_id ASC, t.class_id ASC").
		Scan(&rows).Error
	return rows, err
}

// ReplaceNoticeTargets 整体替换通知目标集（编辑时显式重选，不做增量）。
// 目标行硬删重建：联合唯一键 (notice_id, class_id) 与软删共存会挡住重建。
func (r *NoticeRepo) ReplaceNoticeTargets(ctx context.Context, kindergartenID, noticeID uint64, classIDs []uint64) error {
	uniq := make([]uint64, 0, len(classIDs))
	seen := make(map[uint64]struct{}, len(classIDs))
	for _, id := range classIDs {
		if id == 0 {
			continue
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		uniq = append(uniq, id)
	}
	if len(uniq) == 0 {
		return errors.New("EMPTY_NOTICE_TARGETS")
	}
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := tx.Unscoped().Where("notice_id = ?", noticeID).Delete(&domain.NoticeTarget{}).Error; err != nil {
			return err
		}
		rows := make([]domain.NoticeTarget, 0, len(uniq))
		for _, classID := range uniq {
			rows = append(rows, domain.NoticeTarget{
				NoticeID: noticeID, ClassID: classID, KindergartenID: kindergartenID,
			})
		}
		return tx.Create(&rows).Error
	})
}

// ClearNoticeTargets 清空通知目标集：草稿允许没有接收范围（D2），发布前必须重新选择。
func (r *NoticeRepo) ClearNoticeTargets(ctx context.Context, noticeID uint64) error {
	return r.db.WithContext(ctx).Unscoped().
		Where("notice_id = ?", noticeID).
		Delete(&domain.NoticeTarget{}).Error
}

func (r *NoticeRepo) baseNoticeListQuery(
	kindergartenID uint64,
	classID *uint64,
	category string,
	status *int8,
	keyword string,
) *gorm.DB {
	q := r.db.Table("notices AS n").
		Joins("INNER JOIN kindergartens AS k ON k.id = n.kindergarten_id AND k.deleted_at IS NULL").
		Joins("INNER JOIN users AS u ON u.id = n.creator_id AND u.deleted_at IS NULL").
		Where("n.kindergarten_id = ? AND n.deleted_at IS NULL", kindergartenID)
	if classID != nil && *classID > 0 {
		// 按目标班级过滤：命中目标集即返回
		q = q.Where(`EXISTS (SELECT 1 FROM notice_targets t
			WHERE t.notice_id = n.id AND t.deleted_at IS NULL AND t.class_id = ?)`, *classID)
	}
	if category != "" {
		q = q.Where("n.category = ?", category)
	}
	if status != nil {
		q = q.Where("n.status = ?", *status)
	}
	if kw := strings.TrimSpace(keyword); kw != "" {
		q = q.Where("n.title LIKE ?", "%"+kw+"%")
	}
	return q
}

func (r *NoticeRepo) ListNotices(
	ctx context.Context,
	kindergartenID uint64,
	classID *uint64,
	category string,
	status *int8,
	keyword string,
	offset, limit int,
) ([]NoticeListRow, int64, error) {
	base := r.baseNoticeListQuery(kindergartenID, classID, category, status, keyword)
	var total int64
	if err := base.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}
	// Shared lists historically count all logged readers. Dedicated lists
	// must use the same live audience as the detail and teacher overview.
	sel := base.Session(&gorm.Session{}).
		Select(`n.id,
			n.category,
			n.title,
			n.creator_id,
			` + RosterNicknameSQL("u", "n.kindergarten_id", "") + ` AS creator_nick,
			n.status,
			n.published_at,
			n.created_at,
			CASE WHEN BINARY k.app_channel = 'shared' THEN
				(SELECT COUNT(DISTINCT rl.user_id) FROM notice_read_logs rl WHERE rl.notice_id = n.id)
				ELSE ` + noticeReadUsersSQL + ` END AS read_users,
			` + noticeTargetParentTotalSQL + ` AS parent_total`).
		Order("CASE WHEN n.status=2 THEN COALESCE(n.published_at,n.created_at) ELSE n.created_at END DESC, n.id DESC").
		Offset(offset).Limit(limit)
	var rows []NoticeListRow
	if err := sel.Scan(&rows).Error; err != nil {
		return nil, 0, err
	}
	ids := make([]uint64, 0, len(rows))
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	names, err := r.ClassNamesByNoticeIDs(ctx, kindergartenID, ids)
	if err != nil {
		return nil, 0, err
	}
	for i := range rows {
		rows[i].ClassNames = names[rows[i].ID]
	}
	return rows, total, nil
}

// FindNoticeByID 园所内通知（未删），预加载班级与创建者。
func (r *NoticeRepo) FindNoticeByID(ctx context.Context, kindergartenID, noticeID uint64) (*domain.Notice, error) {
	var n domain.Notice
	err := r.db.WithContext(ctx).
		Preload("Class").
		Preload("Creator", businessCreator(kindergartenID)).
		Where("kindergarten_id = ? AND id = ? AND deleted_at IS NULL", kindergartenID, noticeID).
		First(&n).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &n, nil
}

func (r *NoticeRepo) ListAttachmentsByNoticeID(ctx context.Context, noticeID uint64) ([]domain.NoticeAttachment, error) {
	var list []domain.NoticeAttachment
	err := r.db.WithContext(ctx).
		Where("notice_id = ?", noticeID).
		Order("sort_num ASC, id ASC").
		Find(&list).Error
	return list, err
}

// AttachmentCountsByNoticeIDs 批量统计附件数，老师端列表 attachments_count 的唯一来源。
// 一次聚合而不是逐条 N+1；没有附件的通知不出现在 map 中，调用方按 0 处理。
func (r *NoticeRepo) AttachmentCountsByNoticeIDs(ctx context.Context, noticeIDs []uint64) (map[uint64]int, error) {
	out := make(map[uint64]int, len(noticeIDs))
	if len(noticeIDs) == 0 {
		return out, nil
	}
	var rows []struct {
		NoticeID uint64 `gorm:"column:notice_id"`
		Cnt      int    `gorm:"column:cnt"`
	}
	err := r.db.WithContext(ctx).Model(&domain.NoticeAttachment{}).
		Select("notice_id, COUNT(*) AS cnt").
		Where("notice_id IN ?", noticeIDs).
		Group("notice_id").
		Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		out[row.NoticeID] = row.Cnt
	}
	return out, nil
}

func (r *NoticeRepo) FindLatestAudit(ctx context.Context, kindergartenID, noticeID uint64) (*domain.ContentAudit, error) {
	var ca domain.ContentAudit
	err := r.db.WithContext(ctx).
		Where("kindergarten_id = ? AND target_type = ? AND target_id = ? AND deleted_at IS NULL",
			kindergartenID, domain.AuditTargetNotice, noticeID).
		Order("id DESC").
		First(&ca).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil
		}
		return nil, err
	}
	return &ca, nil
}

// SaveContentAudit 新建或更新同目标审核记录（单条覆盖）。
func (r *NoticeRepo) SaveContentAudit(ctx context.Context, ca *domain.ContentAudit) error {
	var existing domain.ContentAudit
	err := r.db.WithContext(ctx).
		Where("kindergarten_id = ? AND target_type = ? AND target_id = ? AND deleted_at IS NULL",
			ca.KindergartenID, ca.TargetType, ca.TargetID).
		First(&existing).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return r.db.WithContext(ctx).Create(ca).Error
		}
		return err
	}
	existing.ReviewerID = ca.ReviewerID
	existing.Status = ca.Status
	existing.ReviewedAt = ca.ReviewedAt
	existing.RejectReason = ca.RejectReason
	return r.db.WithContext(ctx).Save(&existing).Error
}

// FindUserDisplay 取用户昵称与头像（未删用户）。
func (r *NoticeRepo) FindUserDisplay(ctx context.Context, kindergartenID, userID uint64) (nickname, avatar string, ok bool) {
	return businessReviewer(ctx, r.db, kindergartenID, userID)
}

// NoticeReadStatsRow 某一批通知的已读 / 已确认 / 目标范围去重家长数。
type NoticeReadStatsRow struct {
	NoticeID    uint64 `gorm:"column:notice_id"`
	ReadUsers   int64  `gorm:"column:read_users"`
	Confirmed   int64  `gorm:"column:confirmed"`
	ParentTotal int64  `gorm:"column:parent_total"`
}

// NoticeReadStatsBatch 一次聚合一批通知的已读 / 已确认 / 分母，供列表避免逐条 3 查询的 N+1。
// 三条计数都限制在目标范围（本园、命中目标班的学生家长）内并 COUNT(DISTINCT sp.user_id)，
// 与单条 NoticeReadStats 完全同口径：
//   - LEFT JOIN 右侧是读日志，删除条件写在 ON 上——挪到 WHERE 会把没有读记录的家长整行过滤掉；
//   - 目标范围外的脏日志（无关班 / 非本园用户）因 join 不命中而不计入。
//
// 没有家长/读记录的通知不会出现在返回 map 中，调用方按零值处理。
func (r *NoticeRepo) NoticeReadStatsBatch(ctx context.Context, kindergartenID uint64, noticeIDs []uint64) (map[uint64]NoticeReadStatsRow, error) {
	out := make(map[uint64]NoticeReadStatsRow, len(noticeIDs))
	if len(noticeIDs) == 0 {
		return out, nil
	}
	var rows []NoticeReadStatsRow
	err := r.db.WithContext(ctx).Raw(`
SELECT t.notice_id,
       COUNT(DISTINCT sp.user_id) AS parent_total,
       COUNT(DISTINCT CASE WHEN rl.id IS NOT NULL THEN sp.user_id END) AS read_users,
       COUNT(DISTINCT CASE WHEN rl.confirmed_at IS NOT NULL THEN sp.user_id END) AS confirmed
FROM notice_targets t
`+noticeRecipientJoins+`
WHERE t.notice_id IN ? AND t.kindergarten_id = ? AND t.deleted_at IS NULL
GROUP BY t.notice_id
`, noticeIDs, kindergartenID).Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	for _, row := range rows {
		out[row.NoticeID] = row
	}
	return out, nil
}

// NoticeOverviewStats 是老师端 08 页头部概览：完整可见通知集中的总数、已发布数、
// 已发布通知平均已读率。平均只纳入有目标家长的已发布通知，撤回通知不参与。
type NoticeOverviewStats struct {
	TotalCount     int64
	PublishedCount int64
	AvgReadRate    sql.NullInt64
}

// noticeReadUsersSQL 与 NoticeReadStatsBatch 同口径，限定在本园目标班家长内。
const noticeReadUsersSQL = `(SELECT COUNT(DISTINCT rl.user_id)
	FROM notice_targets t
	` + noticeTargetFamilyJoins + `
	INNER JOIN notice_read_logs rl ON rl.notice_id = t.notice_id AND rl.user_id = sp.user_id AND rl.deleted_at IS NULL
	WHERE t.notice_id = n.id AND t.kindergarten_id = n.kindergarten_id AND t.deleted_at IS NULL)`

// NoticeOverviewStatsForClasses 基于完整可见通知集聚合，不受列表 status/category/page 影响。
func (r *NoticeRepo) NoticeOverviewStatsForClasses(ctx context.Context, kindergartenID uint64, classIDs []uint64, userID uint64) (NoticeOverviewStats, error) {
	var out NoticeOverviewStats
	visibility := "(n.status = ? AND n.creator_id = ?)"
	args := []any{domain.NoticeStatusPublished, domain.NoticeStatusPublished, kindergartenID}
	if len(classIDs) > 0 {
		visibility = `((EXISTS (SELECT 1 FROM notice_targets t
			WHERE t.notice_id = n.id AND t.deleted_at IS NULL AND t.class_id IN ?)
			AND (n.status <> ? OR n.creator_id = ?))
			OR (n.status = ? AND n.creator_id = ?))`
		args = append(args, classIDs, domain.NoticeStatusDraft, userID, domain.NoticeStatusDraft, userID)
	} else {
		args = append(args, domain.NoticeStatusDraft, userID)
	}
	err := r.db.WithContext(ctx).Raw(`
SELECT COUNT(*) AS total_count,
       COALESCE(SUM(CASE WHEN status = ? THEN 1 ELSE 0 END), 0) AS published_count,
       ROUND(AVG(CASE WHEN status = ? AND parent_total > 0
           THEN FLOOR(read_users * 100 / parent_total) END)) AS avg_read_rate
FROM (
    SELECT n.id, n.status,
           `+noticeTargetParentTotalSQL+` AS parent_total,
           `+noticeReadUsersSQL+` AS read_users
    FROM notices n
    WHERE n.kindergarten_id = ? AND n.deleted_at IS NULL AND `+visibility+`
) visible`, args...).Scan(&out).Error
	return out, err
}

// noticeHasUnreadParentSQL 与 NoticeReadStatsBatch 同口径：目标范围内至少一位家长没有读记录。
// 外层查询使用 notices AS n；通知是否可见由调用方再叠加目标班条件。
const noticeHasUnreadParentSQL = `EXISTS (
	SELECT 1 FROM notice_targets t
	` + noticeTargetFamilyJoins + `
	WHERE t.notice_id = n.id AND t.kindergarten_id = ? AND t.deleted_at IS NULL
	  AND NOT EXISTS (
		SELECT 1 FROM notice_read_logs rl
		WHERE rl.notice_id = n.id AND rl.user_id = sp.user_id AND rl.deleted_at IS NULL
	  )
)`

const noticeUnreadParentCountSQL = `(SELECT COUNT(DISTINCT sp.user_id)
	FROM notice_targets t
	` + noticeTargetFamilyJoins + `
	WHERE t.notice_id = n.id AND t.kindergarten_id = ? AND t.deleted_at IS NULL
	  AND NOT EXISTS (
		SELECT 1 FROM notice_read_logs rl
		WHERE rl.notice_id = n.id AND rl.user_id = sp.user_id AND rl.deleted_at IS NULL
	  )
)`

// Materialize current guardians only for classes targeted by visible published notices.
// A notice visible to one selected class can still have unread guardians in its other target classes.
const noticeHomeGuardianPairsSQL = `(SELECT DISTINCT s.class_id, sp.user_id
	FROM (
		SELECT DISTINCT scope.class_id
		FROM notice_targets scope
		JOIN notices candidate ON candidate.id = scope.notice_id AND candidate.kindergarten_id = scope.kindergarten_id
		WHERE scope.kindergarten_id = ? AND scope.deleted_at IS NULL
		  AND candidate.status = ? AND candidate.deleted_at IS NULL
		  AND EXISTS (SELECT 1 FROM notice_targets visible
			WHERE visible.notice_id = candidate.id AND visible.deleted_at IS NULL AND visible.class_id IN ?)
	) target_classes
	JOIN students s ON s.class_id = target_classes.class_id AND s.kindergarten_id = ?
	` + MessageGuardianJoins + `
	)`

const noticeHomeUnreadGuardiansSQL = `FROM notice_targets t
	JOIN ` + noticeHomeGuardianPairsSQL + ` g ON g.class_id = t.class_id
	LEFT JOIN notice_read_logs rl ON rl.notice_id = t.notice_id AND rl.user_id = g.user_id AND rl.deleted_at IS NULL
	WHERE t.notice_id = n.id AND t.kindergarten_id = ? AND t.deleted_at IS NULL AND rl.id IS NULL`

// A short history, including a single broadcast, can be cheaper to read directly.
// Evaluate the bounded gate in the same statement as the candidate result.
const noticeHomeHasHistorySQL = `EXISTS (
	SELECT 1 FROM notices history
	WHERE history.kindergarten_id = ? AND history.status = ? AND history.deleted_at IS NULL
	  AND EXISTS (SELECT 1 FROM notice_targets visible
		WHERE visible.notice_id = history.id AND visible.deleted_at IS NULL AND visible.class_id IN ?)
	LIMIT 1 OFFSET 4
)`

const noticeHomeHasUnreadSQL = `CASE WHEN ` + noticeHomeHasHistorySQL + `
	THEN EXISTS (SELECT 1 ` + noticeHomeUnreadGuardiansSQL + `)
	ELSE ` + noticeHasUnreadParentSQL + ` END`

const noticeHomeUnreadCountSQL = `CASE WHEN ` + noticeHomeHasHistorySQL + `
	THEN (SELECT COUNT(DISTINCT g.user_id) ` + noticeHomeUnreadGuardiansSQL + `)
	ELSE ` + noticeUnreadParentCountSQL + ` END`

func noticeHomeUnreadArgs(kindergartenID uint64, classIDs []uint64) []any {
	return []any{kindergartenID, domain.NoticeStatusPublished, classIDs, kindergartenID, domain.NoticeStatusPublished, classIDs, kindergartenID, kindergartenID, kindergartenID}
}

func noticeHomeVisible(db *gorm.DB, kindergartenID uint64, classIDs []uint64) *gorm.DB {
	return db.Table("notices AS n").
		Where("n.kindergarten_id = ? AND n.status = ? AND n.deleted_at IS NULL", kindergartenID, domain.NoticeStatusPublished).
		Where(`EXISTS (SELECT 1 FROM notice_targets visible
			WHERE visible.notice_id = n.id AND visible.deleted_at IS NULL AND visible.class_id IN ?)`, classIDs)
}

// CountUnreadNoticesForClasses counts visible published notices with at least one unread guardian.
func (r *NoticeRepo) CountUnreadNoticesForClasses(ctx context.Context, kindergartenID uint64, classIDs []uint64) (int64, error) {
	var count int64
	if len(classIDs) == 0 {
		return count, nil
	}
	err := noticeHomeVisible(r.db.WithContext(ctx), kindergartenID, classIDs).
		Where(noticeHomeHasUnreadSQL, noticeHomeUnreadArgs(kindergartenID, classIDs)...).
		Count(&count).Error
	return count, err
}

// LatestUnreadNoticeForClasses selects the latest unread notice across the full visible history.
func (r *NoticeRepo) LatestUnreadNoticeForClasses(ctx context.Context, kindergartenID uint64, classIDs []uint64) (*domain.Notice, int64, error) {
	if len(classIDs) == 0 {
		return nil, 0, nil
	}
	var row struct {
		domain.Notice
		UnreadParents int64 `gorm:"column:unread_parents"`
	}
	args := noticeHomeUnreadArgs(kindergartenID, classIDs)
	err := noticeHomeVisible(r.db.WithContext(ctx), kindergartenID, classIDs).
		Select(`n.*, `+noticeHomeUnreadCountSQL+` AS unread_parents`, args...).
		Where(noticeHomeHasUnreadSQL, args...).
		Order("COALESCE(n.published_at,n.created_at) DESC, n.id DESC").
		Limit(1).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, 0, nil
	}
	if err != nil {
		return nil, 0, err
	}
	return &row.Notice, row.UnreadParents, nil
}

// CountNoticeRecipientsForClasses 预览阶段的家长分母：与 noticeTargetParentTotalSQL 同源，
// 同一家长多个孩子/多个目标班只计一人。
func (r *NoticeRepo) CountNoticeRecipientsForClasses(ctx context.Context, kindergartenID uint64, classIDs []uint64) (int64, error) {
	if len(classIDs) == 0 {
		return 0, nil
	}
	var total int64
	err := r.db.WithContext(ctx).Raw(`SELECT COUNT(DISTINCT sp.user_id)
		FROM students s
		`+MessageGuardianJoins+`
		WHERE s.kindergarten_id = ? AND s.class_id IN ?`,
		kindergartenID, classIDs).Scan(&total).Error
	return total, err
}

// NoticeRecipientChild 是通知目标范围内的一对「家长账号 × 孩子」。
// 未读提醒必须按孩子写 child 作用域消息；global 仅限全园所有孩子的广播。
type NoticeRecipientChild struct {
	UserID    uint64 `gorm:"column:user_id"`
	StudentID uint64 `gorm:"column:student_id"`
}

// ListNoticeRecipientChildren 返回通知目标范围内去重的家长-孩子对。
// 同一家长多个孩子在目标班时返回多行，供未读提醒逐孩投递；
// db 由调用方传入，确保提醒事务内的目标范围与读日志使用同一快照。
func (r *NoticeRepo) ListNoticeRecipientChildren(ctx context.Context, db *gorm.DB, kindergartenID, noticeID uint64) ([]NoticeRecipientChild, error) {
	var rows []NoticeRecipientChild
	err := db.WithContext(ctx).Raw(`SELECT DISTINCT sp.user_id, s.id AS student_id
		FROM notice_targets t
		`+noticeTargetFamilyJoins+`
		WHERE t.notice_id = ? AND t.kindergarten_id = ? AND t.deleted_at IS NULL
		ORDER BY sp.user_id ASC, s.id ASC`, noticeID, kindergartenID).Scan(&rows).Error
	return rows, err
}

// NoticeReadStats 某通知的已读人数、确认人数、目标范围去重家长数（分母，多孩只计一人）。
// 老师端/管理端共用这一处，保证两端 read_rate 一致；单条查询委托批量聚合，避免两套口径漂移。
func (r *NoticeRepo) NoticeReadStats(ctx context.Context, kindergartenID, noticeID uint64) (readUsers, confirmed, parentTotal int64, err error) {
	rows, err := r.NoticeReadStatsBatch(ctx, kindergartenID, []uint64{noticeID})
	if err != nil {
		return 0, 0, 0, err
	}
	row := rows[noticeID]
	return row.ReadUsers, row.Confirmed, row.ParentTotal, nil
}

// FilterHasUnconfirmedReaders 只保留「待确认」通知：
// 已发布 + need_confirm=true + 目标范围内存在读了但还没确认的家长。
// 条件全部下推到 SQL，在分页前生效——先分页再内存筛会让 total 与翻页错位。
func (r *NoticeRepo) FilterHasUnconfirmedReaders(q *gorm.DB, kindergartenID uint64) *gorm.DB {
	return q.Where(`notices.status = ? AND notices.need_confirm = ?
		AND EXISTS (
			SELECT 1 FROM notice_read_logs rl
			WHERE rl.notice_id = notices.id AND rl.deleted_at IS NULL AND rl.confirmed_at IS NULL
			  AND EXISTS (
				SELECT 1 FROM notice_targets t
				`+noticeTargetFamilyJoins+`
				WHERE t.notice_id = rl.notice_id AND t.kindergarten_id = ? AND t.deleted_at IS NULL
					AND sp.user_id = rl.user_id
			  )
		)`, domain.NoticeStatusPublished, true, kindergartenID)
}

// NoticeFamilyCounts 家庭级通知计数（家长端列表/首页角标共用）：
// unread 与 is_read=false 同口径，pending 与 pending=true 同口径。
// 三者都由同一份「本园 + 已发布 + 目标命中」查询派生，因此 total 与列表 total 一致。
type NoticeFamilyCounts struct {
	Total   int64 `gorm:"column:total"`
	Unread  int64 `gorm:"column:unread"`
	Pending int64 `gorm:"column:pending"`
}

// NoticeFamilyCounts 一次聚合算出总数 / 未读数 / 待确认数。
// 家庭级全量：不叠加 category / is_read / pending / 分页过滤；同一通知多孩命中只计一行。
func (r *NoticeRepo) NoticeFamilyCounts(
	ctx context.Context,
	kindergartenID uint64,
	classIDs []uint64,
	userID uint64,
) (NoticeFamilyCounts, error) {
	var out NoticeFamilyCounts
	if len(classIDs) == 0 {
		return out, nil
	}
	q := r.FilterByTargetHit(r.db.WithContext(ctx).Model(&domain.Notice{}).
		Where("kindergarten_id = ? AND status = ?", kindergartenID, domain.NoticeStatusPublished), classIDs)
	err := q.Select(`COUNT(*) AS total,
		COALESCE(SUM(CASE WHEN NOT EXISTS (
			SELECT 1 FROM notice_read_logs rl
			WHERE rl.notice_id = notices.id AND rl.user_id = ? AND rl.deleted_at IS NULL
		) THEN 1 ELSE 0 END), 0) AS unread,
		COALESCE(SUM(CASE WHEN notices.need_confirm = ? AND NOT EXISTS (
			SELECT 1 FROM notice_read_logs rl
			WHERE rl.notice_id = notices.id AND rl.user_id = ?
				AND rl.confirmed_at IS NOT NULL AND rl.deleted_at IS NULL
		) THEN 1 ELSE 0 END), 0) AS pending`,
		userID, true, userID).
		Scan(&out).Error
	return out, err
}

func (r *NoticeRepo) IsClassInKindergarten(ctx context.Context, kindergartenID, classID uint64) (bool, error) {
	var n int64
	err := r.db.WithContext(ctx).Model(&domain.Class{}).
		Where("kindergarten_id = ? AND id = ? AND deleted_at IS NULL", kindergartenID, classID).
		Count(&n).Error
	return n > 0, err
}

// ListClassIDsByGrades 年级圈选的班级快照展开：发布时刻该年级下的班级集合。
// 调用方在发布时取一次并落目标表，之后班级增减不影响已发布通知（D2 快照语义）。
func (r *NoticeRepo) ListClassIDsByGrades(ctx context.Context, kindergartenID uint64, grades []string) ([]uint64, error) {
	if len(grades) == 0 {
		return nil, nil
	}
	var ids []uint64
	err := r.db.WithContext(ctx).Model(&domain.Class{}).
		Where("kindergarten_id = ? AND grade IN ? AND deleted_at IS NULL", kindergartenID, grades).
		Order("id ASC").
		Pluck("id", &ids).Error
	return ids, err
}

func (r *NoticeRepo) CreateNotice(ctx context.Context, n *domain.Notice) error {
	return r.db.WithContext(ctx).Create(n).Error
}

func (r *NoticeRepo) CreateAttachments(ctx context.Context, list []domain.NoticeAttachment) error {
	if len(list) == 0 {
		return nil
	}
	return r.db.WithContext(ctx).Create(&list).Error
}

// ListDueScheduledNotices 到期待发布的定时通知（status=1 且 scheduled_at<=now），
// 按预定时间升序供后台 worker 逐条发布；软删通知不参与。
func (r *NoticeRepo) ListDueScheduledNotices(ctx context.Context, now time.Time, limit int) ([]domain.Notice, error) {
	var list []domain.Notice
	err := r.dueScheduledNotices(ctx, now, limit).Find(&list).Error
	return list, err
}

func (r *NoticeRepo) dueScheduledNotices(ctx context.Context, now time.Time, limit int) *gorm.DB {
	if limit <= 0 {
		limit = 100
	}
	return r.db.WithContext(ctx).Model(&domain.Notice{}).
		Where("status = ? AND scheduled_at <= ? AND deleted_at IS NULL", domain.NoticeStatusScheduled, now).
		Order("scheduled_at ASC, id ASC").
		Limit(limit)
}

// NoticeScanCursor 只记录扫描位置，发布时仍须在事务中重读通知和授权。
type NoticeScanCursor struct {
	ScheduledAt time.Time
	ID          uint64
	UpperID     uint64
}

// ScanDueScheduledNotices 按预定时间和编号续扫，前页发布或删除不会改变下一页起点。
func (r *NoticeRepo) ScanDueScheduledNotices(ctx context.Context, now time.Time, limit int, after *NoticeScanCursor) ([]NoticeScanCursor, error) {
	q := r.dueScheduledNotices(ctx, now, limit)
	if after == nil {
		// 同一条查询固定本次轮转的自增编号上界，持续新增的通知不能挤掉队首重试。
		q = q.Select("id, scheduled_at, (SELECT MAX(id) FROM notices) AS upper_id")
	} else {
		q = q.Select("id, scheduled_at, ? AS upper_id", after.UpperID).
			Where("id <= ?", after.UpperID).
			Where("scheduled_at > ? OR (scheduled_at = ? AND id > ?)", after.ScheduledAt, after.ScheduledAt, after.ID)
	}
	var rows []NoticeScanCursor
	err := q.Find(&rows).Error
	return rows, err
}

func (r *NoticeRepo) UpdateNoticeFields(ctx context.Context, kindergartenID, noticeID uint64, patch map[string]interface{}) (int64, error) {
	res := r.db.WithContext(ctx).Model(&domain.Notice{}).
		Where("kindergarten_id = ? AND id = ? AND deleted_at IS NULL", kindergartenID, noticeID).
		Updates(patch)
	return res.RowsAffected, res.Error
}

func (r *NoticeRepo) DeleteAttachmentsByNoticeID(ctx context.Context, noticeID uint64) error {
	return r.db.WithContext(ctx).Unscoped().
		Where("notice_id = ?", noticeID).
		Delete(&domain.NoticeAttachment{}).Error
}

// lockNoticeRow 与老师提醒事务共用同一行锁，线性化「先提醒」与「先已读」。
func lockNoticeRow(tx *gorm.DB, noticeID uint64) error {
	var notice domain.Notice
	return tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("id").First(&notice, noticeID).Error
}

// LockVisibleNoticeForParent 在调用方事务内锁定通知行，同时校验园所与目标班可见性。
// 状态与 need_confirm 必须由调用方在拿到锁后、同一事务内复核，不能退回事务外预检。
func (r *NoticeRepo) LockVisibleNoticeForParent(tx *gorm.DB, kindergartenID, noticeID uint64, classIDs []uint64) (*domain.Notice, error) {
	if len(classIDs) == 0 {
		return nil, gorm.ErrRecordNotFound
	}
	var notice domain.Notice
	q := r.filterByTargetHit(tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND kindergarten_id = ? AND deleted_at IS NULL", noticeID, kindergartenID), classIDs, true)
	if err := q.First(&notice).Error; err != nil {
		return nil, err
	}
	return &notice, nil
}

// RecordReadLog 写入通知已读记录。
// 幂等：已存在的未删记录不刷新 read_at（首次阅读时间才是展示口径）；
// 软删记录会被复活（软删行仍占用 (notice_id, user_id) 唯一索引，直接插入会撞键）。
func (r *NoticeRepo) RecordReadLog(ctx context.Context, noticeID, userID uint64) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockNoticeRow(tx, noticeID); err != nil {
			return err
		}
		return r.RecordReadLogInTx(ctx, tx, noticeID, userID)
	})
}

// RecordReadLogInTx 在已锁定 notice 行的事务内写入已读记录。
func (r *NoticeRepo) RecordReadLogInTx(ctx context.Context, tx *gorm.DB, noticeID, userID uint64) error {
	return r.recordReadLog(ctx, tx, noticeID, userID)
}

func (r *NoticeRepo) recordReadLog(ctx context.Context, db *gorm.DB, noticeID, userID uint64) error {
	var log domain.NoticeReadLog
	err := db.WithContext(ctx).Unscoped().
		Where("notice_id = ? AND user_id = ?", noticeID, userID).
		First(&log).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return db.WithContext(ctx).Create(&domain.NoticeReadLog{
			NoticeID: noticeID, UserID: userID, ReadAt: time.Now(),
		}).Error
	}
	if err != nil {
		return err
	}
	if !log.DeletedAt.Valid {
		return nil
	}
	return db.WithContext(ctx).Unscoped().Model(&domain.NoticeReadLog{}).
		Where("id = ?", log.ID).
		Updates(map[string]any{"deleted_at": nil, "read_at": time.Now()}).Error
}

// RecordConfirmLog 幂等写入通知确认记录，返回库中真实存储的首次 confirmed_at。
// 语义（契约 api-parent/02-notice.md）：
//   - 没有读记录：建行，read_at / confirmed_at 都写本次时间（确认隐含已读）；
//   - 已读未确认：只补 confirmed_at，保留首次 read_at；
//   - 已确认：不刷新 confirmed_at，返回首次时间；
//   - 软删记录：复活并重写两个时间（软删行仍占用 (notice_id, user_id) 唯一索引，直接插入会撞键）。
//
// 一条 INSERT ... ON DUPLICATE KEY UPDATE 完成全部判定，并发双击天然安全（唯一键串行化）；
// 更新子句按 MySQL 从左到右求值，用 deleted_at 旧值区分「复活」与「幂等」，
// 因此 deleted_at = NULL 必须放在最后。写失败原样上抛，由调用方返回 500。
func (r *NoticeRepo) RecordConfirmLog(ctx context.Context, noticeID, userID uint64) (time.Time, error) {
	var confirmedAt time.Time
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockNoticeRow(tx, noticeID); err != nil {
			return err
		}
		var err error
		confirmedAt, err = r.RecordConfirmLogInTx(ctx, tx, noticeID, userID)
		return err
	})
	if err != nil {
		return time.Time{}, err
	}
	return confirmedAt, nil
}

// RecordConfirmLogInTx 在已锁定 notice 行的事务内幂等写入确认记录。
func (r *NoticeRepo) RecordConfirmLogInTx(ctx context.Context, tx *gorm.DB, noticeID, userID uint64) (time.Time, error) {
	return r.recordConfirmLog(ctx, tx, noticeID, userID)
}

func (r *NoticeRepo) recordConfirmLog(ctx context.Context, db *gorm.DB, noticeID, userID uint64) (time.Time, error) {
	now := time.Now()
	err := db.WithContext(ctx).Exec(`
INSERT INTO notice_read_logs (notice_id, user_id, read_at, confirmed_at, deleted_at, created_at, updated_at)
VALUES (?, ?, ?, ?, NULL, ?, ?)
ON DUPLICATE KEY UPDATE
  read_at = IF(deleted_at IS NULL, read_at, VALUES(read_at)),
  confirmed_at = IF(deleted_at IS NULL, COALESCE(confirmed_at, VALUES(confirmed_at)), VALUES(confirmed_at)),
  deleted_at = NULL,
  updated_at = VALUES(updated_at)`,
		noticeID, userID, now, now, now, now).Error
	if err != nil {
		return time.Time{}, err
	}
	var log domain.NoticeReadLog
	if err := db.WithContext(ctx).
		Where("notice_id = ? AND user_id = ?", noticeID, userID).
		First(&log).Error; err != nil {
		return time.Time{}, err
	}
	if log.ConfirmedAt == nil {
		return time.Time{}, errors.New("NOTICE_CONFIRM_LOG_NOT_PERSISTED")
	}
	return *log.ConfirmedAt, nil
}

// TryMarkNoticeReminded 原子领取一次提醒机会：同一家长 24 小时内只有第一个调用返回 true。
// 唯一键让并发请求在 MySQL 行锁上串行；条件更新未命中时 RowsAffected=0，调用方不得写消息。
func (r *NoticeRepo) TryMarkNoticeReminded(ctx context.Context, tx *gorm.DB, noticeID, userID uint64, now time.Time) (bool, error) {
	res := tx.WithContext(ctx).Exec(`
INSERT INTO notice_reminders (notice_id, user_id, last_reminded_at, deleted_at, created_at, updated_at)
VALUES (?, ?, ?, NULL, ?, ?)
ON DUPLICATE KEY UPDATE
  updated_at = IF(last_reminded_at <= VALUES(last_reminded_at) - INTERVAL 24 HOUR, VALUES(updated_at), updated_at),
  last_reminded_at = IF(last_reminded_at <= VALUES(last_reminded_at) - INTERVAL 24 HOUR, VALUES(last_reminded_at), last_reminded_at)`,
		noticeID, userID, now, now, now)
	if res.Error != nil {
		return false, res.Error
	}
	return res.RowsAffected > 0, nil
}

// NoticeReadRosterRow 回执名单一行：按家长去重，代表幼儿取目标范围内最小的 student_id。
type NoticeReadRosterRow struct {
	UserID      uint64     `gorm:"column:user_id"`
	ParentName  string     `gorm:"column:parent_name"`
	Avatar      string     `gorm:"column:avatar"`
	StudentName string     `gorm:"column:student_name"`
	Relation    string     `gorm:"column:relation"`
	ReadAt      *time.Time `gorm:"column:read_at"`
	ConfirmedAt *time.Time `gorm:"column:confirmed_at"`
}

// noticeReadRosterFromSQL 回执名单的公共 FROM：先按家长取目标范围内最小 student_id，
// 再回连该幼儿与关联关系，最后左连读日志（软删不算）。
// 家长范围来自 notice_targets × students × student_parents，与 NoticeReadStatsBatch 同源，
// 因此名单 total 不会超过 total_count。
const noticeReadRosterFromSQL = `FROM (
		SELECT sp.user_id, MIN(s.id) AS student_id
		FROM notice_targets t
		` + noticeTargetFamilyJoins + `
		WHERE t.notice_id = ? AND t.kindergarten_id = ? AND t.deleted_at IS NULL
		GROUP BY sp.user_id
	) pick
	INNER JOIN students st ON st.id = pick.student_id
	INNER JOIN student_parents sp2 ON sp2.student_id = pick.student_id AND sp2.user_id = pick.user_id AND sp2.deleted_at IS NULL
	LEFT JOIN (?) AS u ON u.id = pick.user_id
	LEFT JOIN notice_read_logs rl ON rl.notice_id = ? AND rl.user_id = pick.user_id AND rl.deleted_at IS NULL`

// noticeReadRosterWhere 回执状态过滤：unread 无读日志；unconfirmed 已读未确认；
// confirmed 已确认；read 有读日志（含已确认）。空串不过滤；其它值报错。
func noticeReadRosterWhere(status string) (string, bool) {
	switch status {
	case "":
		return "", true
	case "unread":
		return " WHERE rl.id IS NULL", true
	case "unconfirmed":
		return " WHERE rl.id IS NOT NULL AND rl.confirmed_at IS NULL", true
	case "confirmed":
		return " WHERE rl.confirmed_at IS NOT NULL", true
	case "read":
		return " WHERE rl.id IS NOT NULL", true
	}
	return "", false
}

// ListNoticeReadRoster 分页取回执名单（每家长一行）与筛选后的行数。
// keyword 同时匹配家长昵称与代表幼儿姓名；offset/limit 由服务层按统一分页规则算好，
// 排序按 user_id 升序，保证翻页稳定。名单和总数都必须使用相同的展示范围。
// 先按可见姓名筛选，再分页，避免用已隐藏的跨园昵称查到家长。
func (r *NoticeRepo) ListNoticeReadRoster(
	ctx context.Context,
	kindergartenID, noticeID uint64,
	status, keyword string,
	offset, limit int,
	display *gorm.DB,
) ([]NoticeReadRosterRow, int64, error) {
	where, ok := noticeReadRosterWhere(status)
	if !ok {
		return nil, 0, fmt.Errorf("INVALID_NOTICE_READ_STATUS: %s", status)
	}
	if display == nil {
		return nil, 0, fmt.Errorf("missing read roster display scope")
	}
	args := []any{noticeID, kindergartenID, display, noticeID}
	if kw := strings.TrimSpace(keyword); kw != "" {
		if where == "" {
			where = " WHERE "
		} else {
			where += " AND "
		}
		where += "(u.nickname LIKE ? OR st.name LIKE ?)"
		args = append(args, "%"+kw+"%", "%"+kw+"%")
	}
	var total int64
	if err := r.db.WithContext(ctx).Raw(
		"SELECT COUNT(*) "+noticeReadRosterFromSQL+where,
		args...,
	).Scan(&total).Error; err != nil {
		return nil, 0, err
	}
	if limit <= 0 {
		limit = 20
	}
	if offset < 0 {
		offset = 0
	}
	queryArgs := append(append([]any{}, args...), limit, offset)
	var rows []NoticeReadRosterRow
	err := r.db.WithContext(ctx).Raw(`SELECT pick.user_id,
		COALESCE(u.nickname, '') AS parent_name,
		COALESCE(u.avatar, '') AS avatar,
		st.name AS student_name,
		sp2.relation AS relation,
		rl.read_at AS read_at,
		rl.confirmed_at AS confirmed_at `+noticeReadRosterFromSQL+where+`
		ORDER BY pick.user_id ASC
		LIMIT ? OFFSET ?`,
		queryArgs...,
	).Scan(&rows).Error
	if err != nil {
		return nil, 0, err
	}
	return rows, total, nil
}

// CheckReadStatus 批量查询某用户对一批通知的已读状态。
func (r *NoticeRepo) CheckReadStatus(ctx context.Context, userID uint64, noticeIDs []uint64) (map[uint64]bool, error) {
	if len(noticeIDs) == 0 {
		return map[uint64]bool{}, nil
	}
	var rows []domain.NoticeReadLog
	if err := r.db.WithContext(ctx).Where("user_id = ? AND notice_id IN ?", userID, noticeIDs).Find(&rows).Error; err != nil {
		return nil, err
	}
	result := make(map[uint64]bool, len(rows))
	for _, row := range rows {
		result[row.NoticeID] = !row.ReadAt.IsZero()
	}
	return result, nil
}

// FindReadLogsByUserAndNoticeIDs 批量取某用户对一批通知的已读/确认记录（按 notice_id 索引）。
// 家长端列表的 is_read/is_confirmed 与详情的 read_at/confirmed_at 共用这一处：
// 逐条查会把一页 20 条退化成 20 次查询。没有记录的通知不出现在 map 中。
func (r *NoticeRepo) FindReadLogsByUserAndNoticeIDs(ctx context.Context, userID uint64, noticeIDs []uint64) (map[uint64]domain.NoticeReadLog, error) {
	out := make(map[uint64]domain.NoticeReadLog, len(noticeIDs))
	if len(noticeIDs) == 0 {
		return out, nil
	}
	var rows []domain.NoticeReadLog
	if err := r.db.WithContext(ctx).
		Where("user_id = ? AND notice_id IN ?", userID, noticeIDs).
		Find(&rows).Error; err != nil {
		return nil, err
	}
	for _, row := range rows {
		out[row.NoticeID] = row
	}
	return out, nil
}
