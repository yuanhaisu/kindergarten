package service

import (
	"context"
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/storage/oss"
	"kindergarten-server/pkg/log"
	"kindergarten-server/pkg/pagination"
)

var (
	ErrParentContext       = errors.New("PARENT_CONTEXT")
	ErrParentNotFound      = errors.New("PARENT_NOT_FOUND")
	ErrParentInvalidParams = errors.New("PARENT_INVALID_PARAMS")
	ErrParentForbidden     = errors.New("PARENT_FORBIDDEN")
	// ErrParentPickupCompleted 表示当日已接走，终态后不得再更改今日接走人。
	ErrParentPickupCompleted = errors.New("PARENT_PICKUP_COMPLETED")
	// ErrParentPickupCodeClosed 表示当日发码窗口已结束，不能签发已过期的 active 凭证。
	ErrParentPickupCodeClosed = errors.New("PARENT_PICKUP_CODE_CLOSED")
	// BindStudent 需要区分「学号不存在」与「已绑定」：前者让家长换码，后者换码也没用。
	ErrParentStudentNotFound     = errors.New("PARENT_STUDENT_NOT_FOUND")
	ErrParentStudentAmbiguous    = errors.New("PARENT_STUDENT_AMBIGUOUS")
	ErrParentStudentAlreadyBound = errors.New("PARENT_STUDENT_ALREADY_BOUND")
	// ErrParentReportPeriod 专指成长报告的周期参数不可用（非法 type/date，或 term 没有
	// 覆盖该日期的学年配置）。与 ErrParentInvalidParams 分开，是为了避免 handler 把
	// 「报告周期不正确」误报成「请指定学生」。
	ErrParentReportPeriod = errors.New("PARENT_REPORT_PERIOD")
	// ErrParentLeaveNotCancelable 只有待审批请假可撤销；其余状态一律返回该业务错误。
	ErrParentLeaveNotCancelable = errors.New("PARENT_LEAVE_NOT_CANCELABLE")
)

// 学号格式与家长端 03 的设计校验一致；后端也要挡，避免空串/超长串进入查询。
var parentStudentNoPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,32}$`)

type ParentPortalContext struct {
	UserID         uint64
	KindergartenID uint64
	CurrentStudent *domain.Student
	Students       []domain.Student
	Class          *domain.Class
	Relation       string
	// Relations 是每个孩子与当前家长的 StudentParent 关系码（father/mother/...）。
	// 首页多孩切换要按孩子取称呼，只有 Relation（当前孩子）不够。
	Relations map[uint64]string
	// 仅共享版省略选孩时保留家庭动态，明确选孩的详情按当前孩子验权。
	familyGrowth bool
}

type ParentPortalService struct {
	db       *gorm.DB
	parents  *repository.ParentRepo
	roles    *repository.UserRoleRepo
	students *repository.StudentRepo
	classes  *repository.ClassRepo
	pickup   *repository.PickupRepo
	calendar *repository.CalendarRepo
	notice   *repository.NoticeRepo
	// leave 在构造函数内部创建，不增加构造参数——wire_gen 与既有 14 处测试调用点
	// 都按当前签名构造该服务。
	leave *repository.LeaveRepo
	// points 同理：积分查询统一走 PointRepo，与 admin 侧共用同一批聚合 SQL。
	points *repository.PointRepo
	// taskClock 只用于任务读侧，便于验证业务日期与 RR 首个一致性读的边界。
	taskClock func() time.Time
	// pickupClock 用于接送业务日与锁内时间重验，便于确定性覆盖跨午夜。
	pickupClock func() time.Time
	// mediaClock 用于成长相册的学期边界，避免测试依赖真实日期。
	mediaClock func() time.Time
	// entitlements 用于成长相册聚合班级相册前的逐模块读授权；未注入时班级相册部分失败关闭。
	entitlements ModuleAuthorizer
}

func NewParentPortalService(
	db *gorm.DB,
	parents *repository.ParentRepo,
	roles *repository.UserRoleRepo,
	students *repository.StudentRepo,
	classes *repository.ClassRepo,
	pickup *repository.PickupRepo,
	calendar *repository.CalendarRepo,
	notice *repository.NoticeRepo,
) *ParentPortalService {
	return &ParentPortalService{db: db, parents: parents, roles: roles, students: students, classes: classes, pickup: pickup, calendar: calendar, notice: notice, leave: repository.NewLeaveRepo(db), points: repository.NewPointRepo(db), taskClock: time.Now, pickupClock: time.Now, mediaClock: time.Now}
}

// SetModuleAuthorizer 在 HTTP 装配层注入与 ModuleGate 相同的授权判定器。
// 成长相册跨 growth 与 album 两个模块，不能只依赖路由级 growth 门禁。
func (s *ParentPortalService) SetModuleAuthorizer(authz ModuleAuthorizer) {
	s.entitlements = authz
}

type parentChildSelection uint8

const (
	parentHomeSelection parentChildSelection = iota
	parentStrictSelection
	parentAlbumSelection
	parentChildrenList
	parentUnbindSelection
)

// ResolveContext 沿用共享版首页缺省孩子。专属多孩家庭必须先主动选择。
func (s *ParentPortalService) ResolveContext(ctx context.Context, userID, kindergartenID uint64, studentID *uint64) (*ParentPortalContext, error) {
	return s.resolveParentChild(ctx, userID, kindergartenID, studentID, parentHomeSelection)
}

// ResolveUnbindContext 仅按路径中的幼儿 ID 查找本人关系。允许解除退学前留下的关系，
// 结果只交给解绑事务，不得用于读资料或恢复绑定。
func (s *ParentPortalService) ResolveUnbindContext(ctx context.Context, userID, kindergartenID, id uint64) (*ParentPortalContext, error) {
	pc, err := s.resolveParentChild(ctx, userID, kindergartenID, &id, parentUnbindSelection)
	if errors.Is(err, ErrParentForbidden) {
		return nil, ErrParentNotFound
	}
	return pc, err
}

// ResolveStudentProfileContext 仅在本园恰好绑定一个孩子时允许省略 student_id。
func (s *ParentPortalService) ResolveStudentProfileContext(
	ctx context.Context, userID, kindergartenID uint64, studentID *uint64,
) (*ParentPortalContext, error) {
	return s.resolveParentChild(ctx, userID, kindergartenID, studentID, parentStrictSelection)
}

func (s *ParentPortalService) resolveParentChild(
	ctx context.Context, userID, kindergartenID uint64, studentID *uint64, mode parentChildSelection,
) (*ParentPortalContext, error) {
	if studentID != nil && *studentID == 0 {
		return nil, ErrParentInvalidParams
	}
	ur, err := s.roles.FindParentInKindergarten(ctx, userID, kindergartenID)
	if err != nil {
		return nil, err
	}
	if ur == nil {
		return nil, ErrParentContext
	}
	spRows, err := s.parents.ListStudentParentsForUsersInKindergarten(ctx, kindergartenID, []uint64{userID})
	if err != nil {
		return nil, err
	}
	pc := &ParentPortalContext{
		UserID: userID, KindergartenID: kindergartenID,
		Students: make([]domain.Student, 0, len(spRows)), Relations: make(map[uint64]string, len(spRows)),
	}
	m, dedicated := sessionFrom(ctx)
	if dedicated && m.proof.AlbumReadOnly && mode != parentAlbumSelection && mode != parentChildrenList {
		return nil, ErrParentForbidden
	}
	choiceCount := 0
	now := albumAccessTime(ctx)
	for _, row := range spRows {
		st := row.Student
		// 关联与预加载不是同一条查询，转园或软删除的孩子可能仍在关联行中。
		if st == nil || st.ID != row.StudentID || st.KindergartenID != kindergartenID {
			continue
		}
		if mode == parentUnbindSelection {
			if studentID == nil || st.ID != *studentID {
				continue
			}
		} else if st.Status == parentStudentStatusLeft {
			continue
		}
		if st.Class != nil && st.Class.KindergartenID != kindergartenID {
			continue
		}
		if dedicated {
			if st.Class == nil || st.ClassID == 0 || st.Class.ID != st.ClassID {
				continue
			}
			choiceCount++
			if mode == parentAlbumSelection || mode == parentChildrenList {
				if !dedicatedAlbumAllowed(st, now) || m.proof.AlbumReadOnly && st.Status == 1 {
					continue
				}
			} else if st.Status != 1 && (mode != parentUnbindSelection || st.Status != parentStudentStatusLeft) {
				continue
			}
		}
		pc.Students = append(pc.Students, *st)
		pc.Relations[st.ID] = string(row.Relation)
	}

	// Removing an expired or non-business child from a list never makes
	// an omitted selection safe for an otherwise multi-child family.
	if dedicated && studentID == nil && choiceCount > 1 {
		if mode == parentChildrenList {
			return pc, nil
		}
		return nil, ErrParentInvalidParams
	}
	switch {
	case studentID != nil:
		for i := range pc.Students {
			if pc.Students[i].ID == *studentID {
				pc.CurrentStudent = &pc.Students[i]
				break
			}
		}
		if pc.CurrentStudent == nil {
			return nil, ErrParentForbidden
		}
	case len(pc.Students) == 0:
		if mode == parentChildrenList {
			return pc, nil
		}
		return nil, ErrParentContext
	case len(pc.Students) == 1:
		pc.CurrentStudent = &pc.Students[0]
	case mode == parentStrictSelection || mode == parentAlbumSelection:
		return nil, ErrParentInvalidParams
	default:
		// 仅服务器登记的共享园可以使用历史缺省规则，不采信客户端声明。
		var kg domain.Kindergarten
		if err := s.db.WithContext(ctx).Select("id", "app_channel").First(&kg, kindergartenID).Error; err != nil {
			return nil, err
		}
		if kg.AppChannel != domain.AppChannelShared {
			if mode == parentChildrenList {
				return pc, nil
			}
			return nil, ErrParentInvalidParams
		}
		pc.CurrentStudent = &pc.Students[0]
		pc.familyGrowth = true
	}
	pc.Relation = pc.Relations[pc.CurrentStudent.ID]
	pc.Class = pc.CurrentStudent.Class
	if mode != parentChildrenList {
		if err := selectWriteTarget(ctx, pc.UserID, pc.KindergartenID, pc.CurrentStudent.ClassID, pc.CurrentStudent.ID, domain.ClientRoleParent); err != nil {
			return nil, ErrParentForbidden
		}
		if mode == parentUnbindSelection {
			return pc, nil // Unlinking a relationship never grants a media selection.
		}
		scope := mediaFrom(ctx)
		scope.studentID, scope.classID = pc.CurrentStudent.ID, pc.CurrentStudent.ClassID
	}
	return pc, nil
}

// ResolveMediaContext 是成长相册、班级相册与相册详情共用的严格当前孩子解析。
// 它复用档案链路的「显式 ID 不回退、多孩省略失败关闭」规则，并追加媒体生命周期校验：
// 转班不影响资源历史访问；转园/解绑/退学/毕业超窗一律拒绝。
func (s *ParentPortalService) ResolveMediaContext(
	ctx context.Context,
	userID, kindergartenID uint64,
	studentID *uint64,
) (*ParentPortalContext, error) {
	mode := parentStrictSelection
	if classAlbumRoute(mediaFrom(ctx).route) {
		mode = parentAlbumSelection
	}
	pc, err := s.resolveParentChild(ctx, userID, kindergartenID, studentID, mode)
	if err != nil {
		return nil, err
	}
	if !parentAlbumAccessAllowed(pc.CurrentStudent, albumAccessTime(ctx)) {
		return nil, ErrParentForbidden
	}
	return pc, nil
}

// ResolveContextAllowEmpty 用于登录后的孩子列表，支持空列表和多孩尚未选择的状态。
func (s *ParentPortalService) ResolveContextAllowEmpty(
	ctx context.Context, userID, kindergartenID uint64, studentID *uint64,
) (*ParentPortalContext, error) {
	return s.resolveParentChild(ctx, userID, kindergartenID, studentID, parentChildrenList)
}

// ResolveBindContext 是「加绑孩子」的家长上下文：只要求家长角色，不要求已有孩子。
//
// ResolveContext 在没有任何 StudentParent 时返回 ErrParentContext；但刚用手机号
// 绑定的家长账号可能还没有孩子，此时必须允许调用 /parent/students/bind 加绑。
func (s *ParentPortalService) ResolveBindContext(ctx context.Context, userID, kindergartenID uint64) (*ParentPortalContext, error) {
	ur, err := s.roles.FindParentInKindergarten(ctx, userID, kindergartenID)
	if err != nil {
		return nil, err
	}
	if ur == nil {
		return nil, ErrParentContext
	}
	return &ParentPortalContext{UserID: userID, KindergartenID: kindergartenID}, nil
}

// ResolveTaskContext 的 student_id 必填，只有本园仍绑定的孩子能进入任务。
func (s *ParentPortalService) ResolveTaskContext(
	ctx context.Context, userID, kindergartenID, studentID uint64,
) (*ParentPortalContext, error) {
	return s.ResolveStudentProfileContext(ctx, userID, kindergartenID, &studentID)
}

// ResolvePickupContext 仅在本园恰好绑定一个孩子时允许省略 student_id。
func (s *ParentPortalService) ResolvePickupContext(
	ctx context.Context, userID, kindergartenID uint64, studentID *uint64,
) (*ParentPortalContext, error) {
	return s.ResolveStudentProfileContext(ctx, userID, kindergartenID, studentID)
}

// ListGrowthFeed 家长端统一成长记录流:
// - target_type=1 (全班记录): 孩子所在班级且已同步到班级动态的记录可见
// - target_type=2 (指定学生): 仅目标学生家长可见，不受当前班级与 sync_to_feed 影响
// 支持 year/month 可选过滤
func (s *ParentPortalService) ListGrowthFeed(ctx context.Context, pc *ParentPortalContext, studentID *uint64, year, month int, page, pageSize int) (map[string]any, error) {
	if len(pc.Students) == 0 {
		return map[string]any{"list": []any{}, "total": int64(0), "page": page, "page_size": pageSize}, nil
	}

	db := s.db.WithContext(ctx).Model(&domain.GrowthDailyLog{}).
		Where("growth_daily_logs.kindergarten_id = ?", pc.KindergartenID)

	if year > 0 && month > 0 {
		start := time.Date(year, time.Month(month), 1, 0, 0, 0, 0, time.Local)
		end := start.AddDate(0, 1, 0)
		db = db.Where("growth_daily_logs.date >= ? AND growth_daily_logs.date < ?", start, end)
	}

	// 统一流: 全班记录 + 个体记录(仅目标学生)。可见性规则由 growthLogVisibilityWhere 统一产出。
	{
		var single *domain.Student
		if studentID != nil && *studentID != 0 {
			for i := range pc.Students {
				if pc.Students[i].ID == *studentID {
					single = &pc.Students[i]
					break
				}
			}
			if single == nil {
				return map[string]any{"list": []any{}, "total": int64(0), "page": page, "page_size": pageSize}, nil
			}
		}
		visWhere, visArgs := growthLogVisibilityWhere(pc.KindergartenID, pc.Students, single)
		db = db.Where(visWhere, visArgs...)
	}

	var total int64
	if err := db.Count(&total).Error; err != nil {
		return nil, err
	}

	offset := (page - 1) * pageSize
	var rows []domain.GrowthDailyLog
	if err := preloadSharedUsers(ctx, db, "Creator").Order("growth_daily_logs.date DESC, growth_daily_logs.id DESC").Offset(offset).Limit(pageSize).Find(&rows).Error; err != nil {
		return nil, err
	}
	if err := familyGrowthCreators(ctx, s.db, pc, rows); err != nil {
		return nil, err
	}

	// 批量取卡片渲染所需的关联数据，避免每条记录单独查（一页 20 条会退化成 60+ 次查询）。
	// 空页时跳过全部查询：GORM 对空切片会生成 IN (NULL)。
	logIDs := make([]uint64, 0, len(rows))
	for _, r := range rows {
		logIDs = append(logIDs, r.ID)
	}
	mediaByLog := make(map[uint64][]domain.GrowthMedia)
	likedSet := make(map[uint64]bool)
	commentCounts := make(map[uint64]int64)
	if len(logIDs) > 0 {
		var medias []domain.GrowthMedia
		if err := s.db.WithContext(ctx).Scopes(parentGrowthPhotoScope(pc)).Where("log_id IN ?", logIDs).Order("sort_num ASC, id ASC").Find(&medias).Error; err != nil {
			return nil, err
		}
		for _, m := range medias {
			if m.LogID == nil {
				continue // 未挂载的素材，不属于任何记录
			}
			mediaByLog[*m.LogID] = append(mediaByLog[*m.LogID], m)
		}

		var myLikes []domain.GrowthLike
		if err := s.db.WithContext(ctx).Where("log_id IN ? AND user_id = ?", logIDs, pc.UserID).Find(&myLikes).Error; err != nil {
			return nil, err
		}
		for _, l := range myLikes {
			likedSet[l.LogID] = true
		}

		type commentCountRow struct {
			LogID uint64
			Cnt   int64
		}
		var ccRows []commentCountRow
		if err := s.db.WithContext(ctx).Model(&domain.GrowthComment{}).
			Where("log_id IN ?", logIDs).
			Select("log_id, count(*) as cnt").
			Group("log_id").
			Scan(&ccRows).Error; err != nil {
			return nil, err
		}
		for _, c := range ccRows {
			commentCounts[c.LogID] = c.Cnt
		}
	}

	// 徽章：只取「当前孩子」的授予记录，且见证记录落在本页里。
	// 别的孩子的徽章不该挂到本卡片上。
	badgeByLog := map[uint64]map[string]any{}
	if len(logIDs) > 0 && pc.CurrentStudent != nil {
		var grants []domain.StudentAchievement
		if err := s.db.WithContext(ctx).
			Where("student_id = ? AND log_id IN ?", pc.CurrentStudent.ID, logIDs).
			Find(&grants).Error; err != nil {
			return nil, err
		}
		if len(grants) > 0 {
			achIDs := make([]uint64, 0, len(grants))
			for _, g := range grants {
				achIDs = append(achIDs, g.AchievementID)
			}
			var achs []domain.Achievement
			if err := s.db.WithContext(ctx).Where("id IN ?", achIDs).Find(&achs).Error; err != nil {
				return nil, err
			}
			byID := make(map[uint64]domain.Achievement, len(achs))
			for _, a := range achs {
				byID[a.ID] = a
			}
			for _, g := range grants {
				if g.LogID == nil {
					continue
				}
				if a, ok := byID[g.AchievementID]; ok {
					badgeByLog[*g.LogID] = toBadge(a)
				}
			}
		}
	}

	// 照片点名（仅已确认项；建议对家长不存在）
	pageMediaIDs := make([]uint64, 0)
	for _, ms := range mediaByLog {
		for _, m := range ms {
			pageMediaIDs = append(pageMediaIDs, m.ID)
		}
	}
	confirmedByMedia, err := s.confirmedMediaStudents(ctx, pageMediaIDs)
	if err != nil {
		return nil, err
	}

	for id, ms := range mediaByLog {
		mediaByLog[id] = parentSoloPhotos(ms, confirmedByMedia, pc.CurrentStudent)
	}
	list := assembleFeedItems(rows, mediaByLog, confirmedByMedia, likedSet, commentCounts, badgeByLog)

	return map[string]any{"list": list, "total": total, "page": page, "page_size": pageSize}, nil
}

// feedScope 把内部发送范围映射为家长端展示层 scope。
// 1=全班，2=个体；其他值防御性归为 class（当前可见性查询只返回 1/2）。
// 不直接暴露 target_type，避免客户端耦合服务端数字枚举。
func feedScope(targetType int8) string {
	if targetType == 2 {
		return "individual"
	}
	return "class"
}

// assembleFeedItems 把批量查到的关联数据装配成成长时光列表条目。
// 抽成纯函数是为了可测：响应形状（含「不含冗余字段」）是 spec 的验收点，
// 而批量查询本身依赖真实库，由集成验证覆盖。
func assembleFeedItems(
	rows []domain.GrowthDailyLog,
	mediaByLog map[uint64][]domain.GrowthMedia,
	confirmedByMedia map[uint64][]uint64,
	likedSet map[uint64]bool,
	commentCounts map[uint64]int64,
	badgeByLog map[uint64]map[string]any,
) []map[string]any {
	list := make([]map[string]any, len(rows))
	for i, r := range rows {
		// 只输出卡片实际渲染的内容，以及「只看孩子 / 看全部」两模式必需的 scope。
		// 列表不承载详情页才需要的信息（related_students），
		// 也不输出设计稿从不渲染的冗余字段（target_type/class_name/likes_count/media_count/performance_tags）。
		m := map[string]any{
			"id":             r.ID,
			"scope":          feedScope(r.TargetType),
			"date":           r.Date.Format("2006-01-02"),
			"content":        r.Content,
			"created_at":     r.CreatedAt.UTC().Format(time.RFC3339),
			"media":          toFeedMedia(mediaByLog[r.ID], confirmedByMedia),
			"is_liked":       likedSet[r.ID],
			"comments_count": commentCounts[r.ID],
		}
		if r.Creator != nil {
			m["creator"] = map[string]any{
				"id":       r.CreatorID,
				"nickname": r.Creator.Nickname,
				"avatar":   r.Creator.Avatar,
			}
		}
		// 徽章只在「本条记录是该学生某次获奖的见证」时出现（design D1：见证可空）。
		// 无见证的徽章只体现在已获数里，不落到任何卡片上。
		if b, ok := badgeByLog[r.ID]; ok {
			m["badge"] = b
		}
		list[i] = m
	}
	return list
}

// toBadge 徽章的对外形状。配色不落库——前端按 category 映射 design token 语义色（design D3）。
func toBadge(a domain.Achievement) map[string]any {
	return map[string]any{
		"name":       a.Name,
		"icon":       a.Icon,
		"color_kind": badgeColorKind(a.Category),
	}
}

// badgeColorKind 把徽章类别映射到前端可直接选 token 的色类。
// 只表达「哪套语义色」，不带具体色值——色值 SoT 是 tokens.json。
func badgeColorKind(category string) string {
	switch strings.ToLower(strings.TrimSpace(category)) {
	case "attendance", "task", "tasks", "points", "point":
		return "info"
	case "growth", "art", "arts":
		return "warning"
	default:
		return "info"
	}
}

// feedMediaItem 附件的对外形状。
// 只暴露卡片/详情真正用到的字段；GrowthMedia 其余字段（class_id/log_id/uploader_id/
// file_name/file_size/sort_num/时间戳）是服务端记账信息，序列化出去属于实现泄漏内部字段，
// 与本次砍掉的 target_type/class_name 同类。
// StudentIDs 为照片上「已确认点名」的孩子（家长端筛选与照片标识的依据，design D7）。
type feedMediaItem struct {
	ID         uint64   `json:"id"`
	FileURL    string   `json:"file_url"`
	ThumbURL   string   `json:"thumb_url"`
	FileType   string   `json:"file_type"`
	Duration   int      `json:"duration"`
	StudentIDs []uint64 `json:"student_ids"`
}

func toFeedMedia(rows []domain.GrowthMedia, confirmedByMedia map[uint64][]uint64) []feedMediaItem {
	// 恒返回非 nil 切片：无附件时是 [] 而非 null，前端按 length 判断是否渲染照片区。
	out := make([]feedMediaItem, 0, len(rows))
	for _, m := range rows {
		ids := confirmedByMedia[m.ID]
		if ids == nil {
			ids = []uint64{}
		}
		out = append(out, feedMediaItem{
			ID:         m.ID,
			FileURL:    m.FileURL,
			ThumbURL:   m.ThumbURL,
			FileType:   m.FileType,
			Duration:   m.Duration,
			StudentIDs: ids,
		})
	}
	return out
}

// 读取时再次检查绑定，避免使用请求开始时的旧关联返回已解绑孩子的照片。
func parentGrowthPhotoScope(pc *ParentPortalContext) func(*gorm.DB) *gorm.DB {
	return func(db *gorm.DB) *gorm.DB {
		if pc.CurrentStudent == nil {
			return db.Where("1 = 0")
		}
		return restrictFamilyPhotoSources(db).Where("growth_media.kindergarten_id = ? AND growth_media.file_type = ?", pc.KindergartenID, "image").
			Where("EXISTS (SELECT 1 FROM student_parents sp JOIN students st ON st.id = sp.student_id WHERE sp.user_id = ? AND sp.student_id = ? AND st.kindergarten_id = ? AND st.deleted_at IS NULL AND sp.deleted_at IS NULL)", pc.UserID, pc.CurrentStudent.ID, pc.KindergartenID)
	}
}

// 独立成长记录的收件范围不授予照片权限。当前孩子缺失时仅保留文字。
func parentSoloPhotos(media []domain.GrowthMedia, byMedia map[uint64][]uint64, child *domain.Student) []domain.GrowthMedia {
	out := media[:0]
	for _, m := range media {
		if parentSoloPhotoAllowed(byMedia[m.ID], child) {
			out = append(out, m)
		}
	}
	return out
}

func parentSoloPhotoAllowed(ids []uint64, child *domain.Student) bool {
	return child != nil && child.ID != 0 && len(ids) == 1 && ids[0] == child.ID
}

// 先数出所有有效关联，再判定唯一关联是否为人工确认。不能先过滤掉未知项再把合影当成单人照。
func (s *ParentPortalService) confirmedMediaStudents(ctx context.Context, mediaIDs []uint64) (map[uint64][]uint64, error) {
	out := make(map[uint64][]uint64)
	if len(mediaIDs) == 0 {
		return out, nil
	}
	type mediaStudentRow struct {
		MediaID   uint64
		StudentID uint64
	}
	var rows []mediaStudentRow
	if err := s.db.WithContext(ctx).Model(&domain.GrowthMediaStudent{}).
		Select("media_id, MAX(student_id) AS student_id").
		Where("media_id IN ?", mediaIDs).
		Group("media_id").
		Having("COUNT(*) = 1 AND MAX(status) = ? AND MAX(is_auto) = 0 AND MAX(manual_confirmed) = 1", domain.MediaStudentStatusConfirmed).
		Scan(&rows).Error; err != nil {
		return nil, err
	}
	for _, r := range rows {
		out[r.MediaID] = append(out[r.MediaID], r.StudentID)
	}
	return out, nil
}

// splitPerformanceTags 把库里的逗号串解析成标签数组。
// 契约与 detail.vue 的「表现标签」区块都按数组消费；空串返回空数组而非 [""],
// 否则前端 v-for 会渲染出一个空标签。
func splitPerformanceTags(raw string) []string {
	tags := []string{}
	for _, t := range strings.Split(raw, ",") {
		if t = strings.TrimSpace(t); t != "" {
			tags = append(tags, t)
		}
	}
	return tags
}

// ==================== Pickup ====================

func pickupLabel(t domain.PickupType) string {
	switch t {
	case domain.PickupTypeDropOff:
		return "送入"
	case domain.PickupTypePickUp:
		return "接走"
	default:
		return "未知"
	}
}

// ListPickupRecords 家长查看孩子的接送记录（分页）。
//
// 按当前孩子隔离：显式 student_id 已由 ResolveContext 解析进 CurrentStudent，
// 缺省时也指向默认孩子。不能用 pc.Students 全量取数，否则切到 A 仍会看到
// B 的记录（多孩串数据）。
func (s *ParentPortalService) ListPickupRecords(ctx context.Context, pc *ParentPortalContext, page, pageSize int) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return map[string]any{"list": []any{}, "total": int64(0), "page": page, "page_size": pageSize}, nil
	}

	if page <= 0 {
		page = 1
	}
	if pageSize <= 0 || pageSize > 50 {
		pageSize = 20
	}
	offset := (page - 1) * pageSize

	rows, total, err := s.pickup.ListRecordsByStudentIDs(ctx, pc.KindergartenID, []uint64{pc.CurrentStudent.ID}, offset, pageSize)
	if err != nil {
		return nil, err
	}

	type item struct {
		ID             uint64 `json:"id"`
		Type           int8   `json:"type"`
		TypeLabel      string `json:"type_label"`
		Date           string `json:"date"`
		StudentName    string `json:"student_name"`
		ClassName      string `json:"class_name"`
		PickupName     string `json:"pickup_name"`
		PickupRelation string `json:"pickup_relation"`
		RecordedAt     string `json:"recorded_at"`
		// IsAbnormal 园所是否标记该次接送为异常（老师手动标记）。
		// 家长应能看到某次接送被园所标异常（对齐 admin-05 明细的「状态」列语义）。
		IsAbnormal bool `json:"is_abnormal"`
	}

	list := make([]item, 0, len(rows))
	for _, r := range rows {
		list = append(list, item{
			ID:             r.ID,
			Type:           int8(r.Type),
			TypeLabel:      pickupLabel(r.Type),
			Date:           r.RecordedAt.Format("2006-01-02"),
			StudentName:    r.StudentName,
			ClassName:      r.ClassName,
			PickupName:     r.PickupName,
			PickupRelation: r.PickupRelation,
			RecordedAt:     r.RecordedAt.UTC().Format("2006-01-02T15:04:05Z07:00"),
			IsAbnormal:     r.IsAbnormal,
		})
	}

	return map[string]any{
		"list":      list,
		"total":     total,
		"page":      page,
		"page_size": pageSize,
	}, nil
}

// TodayPickupStatus 家长端「今日接送状态」聚合。
//
// state 只由当日最后一条记录的方向决定（不掺其他数据）：
//   - not_arrived：当日无记录
//   - in_park：最后一条为送入
//   - picked_up：最后一条为接走
//
// in_park_minutes 只在「当日既有送入又有接走」时计算（首次送入 → 最后接走）；
// 只有接走（脏数据）时为 null。
func (s *ParentPortalService) TodayPickupStatus(ctx context.Context, pc *ParentPortalContext) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}
	now := s.pickupClock()
	rows, err := s.pickup.ListRecordsByStudentOnDate(ctx, pc.CurrentStudent.ID, now)
	if err != nil {
		return nil, err
	}
	for i := range rows {
		if !rows[i].Type.Valid() {
			return nil, domain.ErrInvalidPickupType
		}
	}

	state := "not_arrived"
	if n := len(rows); n > 0 {
		if rows[n-1].Type == domain.PickupTypePickUp {
			state = "picked_up"
		} else {
			state = "in_park"
		}
	}
	stateLabels := map[string]string{
		"not_arrived": "未入园",
		"in_park":     "在园中",
		"picked_up":   "已接走",
	}

	var firstDrop, lastPickup *time.Time
	timeline := make([]map[string]any, 0, len(rows))
	for i := range rows {
		r := &rows[i]
		switch r.Type {
		case domain.PickupTypeDropOff:
			if firstDrop == nil {
				t := r.RecordedAt
				firstDrop = &t
			}
		case domain.PickupTypePickUp:
			t := r.RecordedAt
			lastPickup = &t
		}
		timeline = append(timeline, map[string]any{
			"id":              r.ID,
			"type":            int8(r.Type),
			"type_label":      pickupTypeLabel(r.Type),
			"method":          int8(r.Method),
			"method_label":    pickupMethodLabel(r.Method),
			"pickup_name":     r.PickupName,
			"pickup_relation": r.PickupRelation,
			"is_abnormal":     r.IsAbnormal,
			"recorded_at":     r.RecordedAt.UTC().Format(time.RFC3339),
		})
	}

	var inParkMinutes any
	if firstDrop != nil && lastPickup != nil {
		v := int(lastPickup.Sub(*firstDrop).Minutes())
		if v < 0 {
			v = 0
		}
		inParkMinutes = v
	}

	deadline := ResolvePickupDeadline("")
	if pc.Class != nil {
		deadline = ResolvePickupDeadline(pc.Class.PickupDeadline)
	}

	daily, err := repository.NewAttendanceRepo(s.db).DailyRecords(ctx, pc.KindergartenID, nil, &pc.CurrentStudent.ID, teacherPortalDay(now))
	if err != nil {
		return nil, err
	}
	attendance := daily[pc.CurrentStudent.ID]
	resp := map[string]any{
		"on_leave": attendance.Status == domain.AttendanceLeave, "attendance_conflict": attendance.Conflict,
		"date":            now.In(shanghaiLoc()).Format("2006-01-02"),
		"student_id":      pc.CurrentStudent.ID,
		"state":           state,
		"state_label":     stateLabels[state],
		"timeline":        timeline,
		"first_drop_at":   nil,
		"last_pickup_at":  nil,
		"in_park_minutes": inParkMinutes,
		"pickup_deadline": deadline,
	}
	if firstDrop != nil {
		resp["first_drop_at"] = firstDrop.UTC().Format(time.RFC3339)
	}
	if lastPickup != nil {
		resp["last_pickup_at"] = lastPickup.UTC().Format(time.RFC3339)
	}
	return resp, nil
}

// parentRelationLabels 9 个关系码的中文标签。
// 契约约定「前端按 code 映射标签」，这里保留服务端映射供既有响应字段
// （首页称呼、家长详情等）继续使用，也是旧版中文入参归一化的对照表。
var parentRelationLabels = map[domain.ParentRelation]string{
	domain.RelationFather:              "爸爸",
	domain.RelationMother:              "妈妈",
	domain.RelationGrandfather:         "爷爷",
	domain.RelationGrandmother:         "奶奶",
	domain.RelationMaternalGrandfather: "外公",
	domain.RelationMaternalGrandmother: "外婆",
	domain.RelationUncle:               "叔叔",
	domain.RelationAunt:                "阿姨",
	domain.RelationOther:               "其他",
}

func RelationLabel(r domain.ParentRelation) string {
	if v, ok := parentRelationLabels[r]; ok {
		return v
	}
	return string(r)
}

// parentRelationLabel 首页问候语的称呼。relation 缺失（没有 StudentParent 关系或未配置）
// 时回退「家长」，而不是让页面显示空白。不复用 RelationLabel 的兜底：它对未知 code
// 原样返回，会把脏值直接显示成称呼。
func parentRelationLabel(relation string) string {
	if v, ok := parentRelationLabels[domain.ParentRelation(relation)]; ok {
		return v
	}
	return "家长"
}

// normalizePickupRelation 把家长端提交的关系值归一化为 9 个稳定代码。
//
// 旧版家长端（pages/pickup/authorized-create）直接提交中文标签，而契约已统一为代码。
// 写入边界接受这 9 个中文标签并归一化落库，既保证新数据只有一种编码，
// 也不改写存量中文行（历史数据按原值读出，前端映射需兼容）。
func normalizePickupRelation(raw string) (string, bool) {
	v := strings.TrimSpace(raw)
	if v == "" {
		return "", false
	}
	if domain.ParentRelation(v).Valid() {
		return v, true
	}
	for code, label := range parentRelationLabels {
		if label == v {
			return string(code), true
		}
	}
	return "", false
}

// ==================== Authorized Persons ====================

// CreateAuthorizedPersonInput 家长创建授权接送人入参。
type CreateAuthorizedPersonInput struct {
	StudentID       uint64 `json:"student_id"`
	Name            string `json:"name"`
	Phone           string `json:"phone"`
	SmsCode         string `json:"sms_code"`
	IDCardNumber    string `json:"id_card_number"`
	Avatar          string `json:"avatar"`
	Relation        string `json:"relation"`
	AuthType        string `json:"auth_type"` // permanent / temporary
	ExpireAt        string `json:"expire_at"`
	AllowPickup     *bool  `json:"allow_pickup"`
	AllowViewRecord *bool  `json:"allow_view_record"`
	AllowViewStatus *bool  `json:"allow_view_status"`
	AllowGrowthView *bool  `json:"allow_growth_view"`
	NotifyOnPickup  *bool  `json:"notify_on_pickup"`
}

// UpdateAuthorizedPersonInput 家长编辑授权接送人入参。
type UpdateAuthorizedPersonInput struct {
	Name            string `json:"name"`
	Phone           string `json:"phone"`
	Avatar          string `json:"avatar"`
	Relation        string `json:"relation"`
	AuthType        string `json:"auth_type"`
	AllowPickup     *bool  `json:"allow_pickup"`
	AllowViewRecord *bool  `json:"allow_view_record"`
	AllowViewStatus *bool  `json:"allow_view_status"`
	AllowGrowthView *bool  `json:"allow_growth_view"`
	NotifyOnPickup  *bool  `json:"notify_on_pickup"`
	ExpireAt        string `json:"expire_at"`
}

// pickupReviewStatusLabel 授权人审核状态的中文标签（列表 / 创建 / 编辑同源）。
func pickupReviewStatusLabel(status int8) string {
	switch domain.PickupReviewStatus(status) {
	case domain.PickupReviewPending:
		return "待审核"
	case domain.PickupReviewApproved:
		return "已通过"
	case domain.PickupReviewRejected:
		return "已拒绝"
	default:
		return "未知"
	}
}

// ListAuthorizedPersons 家长查看授权接送人列表。
//
// 授权记录挂在具体学生下（PickupAuthorization.StudentID），列表按当前孩子隔离；
// 显式 student_id 由 ResolveContext 解析进 CurrentStudent。用全部 pc.Students
// 取数会把 A 的名单混进 B（多孩串数据）。
//
// validOnly=true 时只返回有效授权人（status=1 && review_status=1 && allow_pickup=true && 未过期），
// 与老师端选人列表、后端二次校验同一口径。
func (s *ParentPortalService) ListAuthorizedPersons(ctx context.Context, pc *ParentPortalContext, validOnly bool, page, pageSize int) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return map[string]any{"list": []any{}, "total": int64(0), "page": page, "page_size": pageSize}, nil
	}

	if page <= 0 {
		page = 1
	}
	if pageSize <= 0 || pageSize > 50 {
		pageSize = 20
	}
	offset := (page - 1) * pageSize

	rows, total, err := s.pickup.ListAuthorizationsByStudentIDs(
		ctx, pc.KindergartenID, []uint64{pc.CurrentStudent.ID}, validOnly, time.Now(), offset, pageSize)
	if err != nil {
		return nil, err
	}

	authTypeLabel := func(t string) string {
		if t == "temporary" {
			return "临时授权"
		}
		return "长期授权"
	}

	list := make([]map[string]any, 0, len(rows))
	for _, r := range rows {
		item := map[string]any{
			"id":                  r.ID,
			"student_id":          r.StudentID,
			"student_name":        r.StudentName,
			"class_name":          r.ClassName,
			"name":                r.Name,
			"phone":               maskPhone(r.Phone),
			"relation":            r.Relation,
			"avatar":              r.Avatar,
			"auth_type":           r.AuthType,
			"auth_type_label":     authTypeLabel(r.AuthType),
			"allow_pickup":        r.AllowPickup,
			"allow_view_record":   r.AllowViewRecord,
			"allow_view_status":   r.AllowViewStatus,
			"allow_growth_view":   r.AllowGrowthView,
			"notify_on_pickup":    r.NotifyOnPickup,
			"status":              r.Status,
			"review_status":       r.ReviewStatus,
			"review_status_label": pickupReviewStatusLabel(r.ReviewStatus),
		}
		if r.ExpireAt != nil {
			item["expire_at"] = r.ExpireAt.UTC().Format(time.RFC3339)
		}
		list = append(list, item)
	}

	return map[string]any{"list": list, "total": total, "page": page, "page_size": pageSize}, nil
}

// CreateAuthorizedPerson 家长添加授权接送人。
func (s *ParentPortalService) CreateAuthorizedPerson(ctx context.Context, pc *ParentPortalContext, req CreateAuthorizedPersonInput) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}
	// 校验必填: name, phone, relation；手机号格式与家长端一致，避免无效联系方式落库。
	phone := strings.TrimSpace(req.Phone)
	if req.Name == "" || phone == "" || req.Relation == "" || !phoneReParent.MatchString(phone) {
		return nil, ErrParentInvalidParams
	}
	relation, ok := normalizePickupRelation(req.Relation)
	if !ok {
		return nil, ErrParentInvalidParams
	}
	// expire_at 可选：省略 = 长期有效；非法值直接拒绝（不静默忽略）。
	var expireAt *time.Time
	if req.ExpireAt != "" {
		t, err := time.Parse(time.RFC3339, req.ExpireAt)
		if err != nil {
			return nil, ErrParentInvalidParams
		}
		expireAt = &t
	}
	// 校验学生归属
	found := false
	for _, st := range pc.Students {
		if st.ID == pc.CurrentStudent.ID {
			found = true
			break
		}
	}
	if !found {
		return nil, ErrParentForbidden
	}

	now := time.Now()

	allowPickup := true
	if req.AllowPickup != nil {
		allowPickup = *req.AllowPickup
	}
	allowViewRecord := false
	if req.AllowViewRecord != nil {
		allowViewRecord = *req.AllowViewRecord
	}
	allowViewStatus := false
	if req.AllowViewStatus != nil {
		allowViewStatus = *req.AllowViewStatus
	}
	allowGrowthView := false
	if req.AllowGrowthView != nil {
		allowGrowthView = *req.AllowGrowthView
	}
	notifyOnPickup := true
	if req.NotifyOnPickup != nil {
		notifyOnPickup = *req.NotifyOnPickup
	}

	authType := req.AuthType
	if authType == "" {
		authType = "permanent"
	}

	auth := &domain.PickupAuthorization{
		StudentID:       pc.CurrentStudent.ID,
		Name:            req.Name,
		Phone:           phone,
		Relation:        relation,
		IDCard:          req.IDCardNumber,
		Avatar:          oss.NormalizeRef(req.Avatar),
		ExpireAt:        expireAt,
		Status:          1, // 1=有效
		CreatorID:       pc.UserID,
		AuthType:        authType,
		AllowPickup:     allowPickup,
		AllowViewRecord: allowViewRecord,
		AllowViewStatus: allowViewStatus,
		AllowGrowthView: allowGrowthView,
		NotifyOnPickup:  notifyOnPickup,
		ReviewStatus:    int8(domain.PickupReviewPending),
	}

	if err := s.withParentMedia(ctx, pc, req.Avatar != "", func(tx *gorm.DB) error {
		ref, err := imageReference(ctx, tx, pc.KindergartenID, pc.UserID, "pickup", req.Avatar)
		if err != nil {
			return ErrParentInvalidParams
		}
		auth.Avatar = ref
		return repository.NewPickupRepo(tx).CreateAuthorization(ctx, auth)
	}); err != nil {
		return nil, err
	}

	statusLabel := pickupReviewStatusLabel(auth.ReviewStatus)

	return map[string]any{
		"id":                  auth.ID,
		"status":              auth.ReviewStatus,
		"status_label":        statusLabel,
		"review_status":       auth.ReviewStatus,
		"review_status_label": statusLabel,
		"created_at":          now.UTC().Format(time.RFC3339),
	}, nil
}

// UpdateAuthorizedPerson 家长编辑授权接送人。
//
// 实质字段（name/phone/relation/avatar/expire_at）有变更时重置审核状态为待审核，
// 并清空 audited_at / audit_remark；仅改开关（allow_* / notify_on_pickup / auth_type）
// 不触发重审。若该授权人是今日指定人且编辑后不再有效，同一事务内清指定并失效凭证。
func (s *ParentPortalService) UpdateAuthorizedPerson(ctx context.Context, pc *ParentPortalContext, authID uint64, req UpdateAuthorizedPersonInput) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}
	// 归属校验
	existing, err := s.pickup.FindAuthorizationByStudent(ctx, pc.CurrentStudent.ID, authID)
	if err != nil {
		return nil, err
	}
	if existing == nil {
		return nil, ErrParentNotFound
	}

	now := time.Now()
	updates := make(map[string]interface{})
	if req.Name != "" {
		updates["name"] = req.Name
	}
	if req.Phone != "" {
		phone := strings.TrimSpace(req.Phone)
		if !phoneReParent.MatchString(phone) {
			return nil, ErrParentInvalidParams
		}
		updates["phone"] = phone
	}
	if req.Relation != "" {
		relation, ok := normalizePickupRelation(req.Relation)
		if !ok {
			return nil, ErrParentInvalidParams
		}
		updates["relation"] = relation
	}
	if req.ExpireAt != "" {
		t, err := time.Parse(time.RFC3339, req.ExpireAt)
		if err != nil {
			return nil, ErrParentInvalidParams
		}
		updates["expire_at"] = t
	}
	if req.AuthType != "" {
		updates["auth_type"] = req.AuthType
	}
	if req.AllowPickup != nil {
		updates["allow_pickup"] = *req.AllowPickup
	}
	if req.AllowViewRecord != nil {
		updates["allow_view_record"] = *req.AllowViewRecord
	}
	if req.AllowViewStatus != nil {
		updates["allow_view_status"] = *req.AllowViewStatus
	}
	if req.AllowGrowthView != nil {
		updates["allow_growth_view"] = *req.AllowGrowthView
	}
	if req.NotifyOnPickup != nil {
		updates["notify_on_pickup"] = *req.NotifyOnPickup
	}

	if len(updates) == 0 && req.Avatar == "" {
		latest, err := s.pickup.FindAuthorizationByStudent(ctx, pc.CurrentStudent.ID, authID)
		if err != nil {
			return nil, err
		}
		if latest == nil {
			return nil, ErrParentNotFound
		}
		return map[string]any{
			"id":                  authID,
			"updated_at":          now.UTC().Format(time.RFC3339),
			"review_status":       latest.ReviewStatus,
			"review_status_label": pickupReviewStatusLabel(latest.ReviewStatus),
		}, nil
	}
	updates["updated_at"] = now

	var updated *domain.PickupAuthorization
	err = s.withParentMedia(ctx, pc, req.Avatar != "", func(tx *gorm.DB) error {
		if req.Avatar != "" {
			// 同一孩子的其他监护人可以保留名单中已显示的照片。只校验来源，
			// 不回写旧键，避免覆盖授权行锁等待期间的换图。
			_, dedicated := sessionFrom(ctx)
			key, managed := mediaFrom(ctx).storage.ManagedKey(req.Avatar)
			if dedicated && managed && key == existing.Avatar {
				file, err := mediaByReference(ctx, tx, pc.KindergartenID, pc.UserID, "pickup", req.Avatar, "", true)
				if err != nil || file.FileType != "image" {
					return ErrParentInvalidParams
				}
			} else {
				ref, err := imageReference(ctx, tx, pc.KindergartenID, pc.UserID, "pickup", req.Avatar)
				if err != nil {
					return ErrParentInvalidParams
				}
				updates["avatar"] = ref
			}
		}
		var err error
		updated, err = repository.NewPickupRepo(tx).UpdateAuthorizationFieldsCascade(ctx, pc.CurrentStudent.ID, authID, updates, time.Now)
		return err
	})
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrParentNotFound
		}
		return nil, err
	}

	return map[string]any{
		"id":                  authID,
		"updated_at":          now.UTC().Format(time.RFC3339),
		"review_status":       updated.ReviewStatus,
		"review_status_label": pickupReviewStatusLabel(updated.ReviewStatus),
	}, nil
}

// DeleteAuthorizedPerson 家长删除授权接送人（软删除）。
//
// 若被删者是今日指定人，仓库层在同一事务内硬删当日指定并失效该生全部有效凭证；
// 重复删除返回 ErrParentNotFound（handler 映射 404）。
func (s *ParentPortalService) DeleteAuthorizedPerson(ctx context.Context, pc *ParentPortalContext, authID uint64) error {
	if pc.CurrentStudent == nil {
		return ErrParentInvalidParams
	}
	deleted, err := s.pickup.DeleteAuthorizationCascade(ctx, pc.CurrentStudent.ID, authID, time.Now)
	if err != nil {
		return err
	}
	if !deleted {
		return ErrParentNotFound
	}
	return nil
}

// ==================== 今日接走人指定 ====================

// DesignatePickupInput 指定今日接走人入参。
type DesignatePickupInput struct {
	AuthorizationID uint64 `json:"authorization_id"`
}

// DesignatePickupPerson 家长指定「今日接走人」。
//
// 指定结果覆盖该孩当日此前的指定，并使该孩当日已生成的接送凭证全部失效
// （旧凭证绑的是前任接走人，换人即作废）。
// 被指定人必须是该孩已审核通过且有效（未撤销、未过期）的授权接送人（I1）。
// 当日已接走时拒绝修改，避免迟到页面覆盖终态后的托管证据。
//
// 与凭证分离的原因见 domain.PickupDailyDesignation 注释：
// 码一次性易失，指定须独立存续，才能回答「原计划谁来接」。
func (s *ParentPortalService) DesignatePickupPerson(ctx context.Context, pc *ParentPortalContext, req DesignatePickupInput) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}
	if req.AuthorizationID == 0 {
		return nil, ErrParentInvalidParams
	}

	// 授权归属/有效性、终态校验、指定写入与旧凭证作废必须位于同一串行化边界。
	// 仓库在锁内重读授权，避免并发撤销后仍使用事务外快照成功落库。
	auth, completed, err := s.pickup.DesignateDailyUnlessPickedUp(
		ctx, pc.KindergartenID, pc.CurrentStudent.ID, req.AuthorizationID, s.pickupClock,
	)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrParentForbidden
	}
	if err != nil {
		return nil, err
	}
	if completed {
		return nil, ErrParentPickupCompleted
	}

	return map[string]any{
		"student_id":       pc.CurrentStudent.ID,
		"authorization_id": req.AuthorizationID,
		"person": map[string]any{
			"name":     auth.Name,
			"relation": auth.Relation,
			"avatar":   auth.Avatar,
		},
		"designated_at": time.Now().UTC().Format(time.RFC3339),
	}, nil
}

// ==================== Pickup QR Code ====================

// pickupQRStateResponse 构造 QR 四态响应骨架：qr_code / person / expire_at 默认 null，
// 仅 active 态由调用方填充。
func pickupQRStateResponse(state string, student map[string]any) map[string]any {
	labels := map[string]string{
		"not_designated": "未指定接走人",
		"auth_invalid":   "接走人授权已失效",
		"active":         "可出示",
		"verified":       "已核验",
	}
	return map[string]any{
		"state":       state,
		"state_label": labels[state],
		"qr_code":     nil,
		"student":     student,
		"person":      nil,
		"expire_at":   nil,
	}
}

func pickupCodeDayEnd(now time.Time) (time.Time, bool) {
	dayEnd := time.Date(now.Year(), now.Month(), now.Day(), 23, 59, 59, 0, now.Location())
	return dayEnd, dayEnd.After(now)
}

// GetQRCode 家长获取接送二维码（绑「学生 + 今日接走人」）。
//
// 统一返回 200 + state（not_designated / auth_invalid / active / verified），
// 4xx 只留给越权与参数错误。判定顺序：已接走（verified）→ 未指定 → 授权失效 → active。
// 凭证当日过期、一次有效；同一接走人刷新复用同一张码，换指定人旧码立即失效。
func (s *ParentPortalService) GetQRCode(ctx context.Context, pc *ParentPortalContext) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}

	now := s.pickupClock()
	student := map[string]any{
		"id":    pc.CurrentStudent.ID,
		"name":  pc.CurrentStudent.Name,
		"photo": pc.CurrentStudent.Avatar, // Student 域无独立 photo 字段，复用 avatar
	}

	var resp map[string]any
	retryDay := errors.New("pickup qr day changed")
	// 取码与指定共用学生行锁：锁内重读终态、指定和有效凭证，避免重新指定后
	// 仍生成绑定旧接走人的 active 凭证。授权锁等待跨午夜时重试新业务日。
	for attempt := 0; attempt < 2; attempt++ {
		err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			var lockedStudent domain.Student
			if err := tx.Select("id").
				Clauses(clause.Locking{Strength: "UPDATE"}).
				Where("id = ?", pc.CurrentStudent.ID).
				First(&lockedStudent).Error; err != nil {
				return err
			}
			now = s.pickupClock()

			// 已核验：当日最后一条记录为接走 → 不再发新码。必须先校验当日全部记录，
			// 否则 [送入, 未知, 送入] 会被最后一条合法送入掩盖。
			var records []domain.PickupRecord
			err := tx.Where("student_id = ? AND date = ? AND deleted_at IS NULL",
				pc.CurrentStudent.ID, now.Format("2006-01-02")).
				Order("recorded_at DESC, id DESC").
				Find(&records).Error
			if err != nil {
				return err
			}
			for i := range records {
				if !records[i].Type.Valid() {
					return domain.ErrInvalidPickupType
				}
			}
			if len(records) > 0 && records[0].Type == domain.PickupTypePickUp {
				resp = pickupQRStateResponse("verified", student)
				return nil
			}

			// 未指定今日接走人
			var desig domain.PickupDailyDesignation
			err = tx.Where("student_id = ? AND date = ?", pc.CurrentStudent.ID, now.Format("2006-01-02")).
				First(&desig).Error
			if errors.Is(err, gorm.ErrRecordNotFound) {
				resp = pickupQRStateResponse("not_designated", student)
				return nil
			}
			if err != nil {
				return err
			}

			// 指定人必须锁内重读：普通 Preload 快照可能跨越并发撤销，随后新建 active 无效码。
			var auth domain.PickupAuthorization
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
				Where("id = ? AND student_id = ? AND deleted_at IS NULL", desig.AuthorizationID, pc.CurrentStudent.ID).
				First(&auth).Error; err != nil {
				if errors.Is(err, gorm.ErrRecordNotFound) {
					resp = pickupQRStateResponse("auth_invalid", student)
					return nil
				}
				return err
			}

			// 授权行锁等待可能跨越到期或午夜；按拿锁后的当前时间重验，跨日则重试业务日。
			lockedAt := s.pickupClock()
			if lockedAt.Format("2006-01-02") != now.Format("2006-01-02") {
				return retryDay
			}
			now = lockedAt

			// 指定人已不在有效授权集合内（I1 二次校验）
			if !authorizationValid(&auth, now) {
				resp = pickupQRStateResponse("auth_invalid", student)
				return nil
			}

			person := map[string]any{
				"name":     auth.Name,
				"relation": auth.Relation,
				"photo":    auth.Avatar,
			}

			// 已有有效凭证且仍绑定同一接走人 → 直接复用
			var qr domain.PickupQRCode
			err = tx.Where("student_id = ? AND is_active = ?", pc.CurrentStudent.ID, true).
				Order("id DESC").
				First(&qr).Error
			if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
				return err
			}
			var lastPickup domain.PickupRecord
			pickupErr := tx.Where("student_id = ? AND date = ? AND type = ? AND deleted_at IS NULL",
				pc.CurrentStudent.ID, now.Format("2006-01-02"), domain.PickupTypePickUp).
				Order("recorded_at DESC, id DESC").
				First(&lastPickup).Error
			if pickupErr != nil && !errors.Is(pickupErr, gorm.ErrRecordNotFound) {
				return pickupErr
			}
			if err == nil && qr.ExpireAt.After(now) && qr.AuthorizationID == desig.AuthorizationID &&
				(errors.Is(pickupErr, gorm.ErrRecordNotFound) || qr.CreatedAt.After(lastPickup.RecordedAt)) {
				resp = pickupQRStateResponse("active", student)
				resp["qr_code"] = qr.Code
				resp["person"] = person
				resp["expire_at"] = qr.ExpireAt.UTC().Format(time.RFC3339)
				return nil
			}

			dayEnd, canIssue := pickupCodeDayEnd(now)
			if !canIssue {
				return ErrParentPickupCodeClosed
			}

			// 失效旧码后生成新码（绑指定的接走人）
			if err := tx.Model(&domain.PickupQRCode{}).
				Where("student_id = ? AND is_active = ?", pc.CurrentStudent.ID, true).
				Update("is_active", false).Error; err != nil {
				return err
			}

			newQR := &domain.PickupQRCode{
				StudentID:       pc.CurrentStudent.ID,
				AuthorizationID: desig.AuthorizationID,
				Code:            generateQRCodeToken(),
				ExpireAt:        dayEnd,
				IsActive:        true,
			}
			if err := tx.Select("StudentID", "AuthorizationID", "Code", "ExpireAt", "IsActive").
				Create(newQR).Error; err != nil {
				return err
			}

			resp = pickupQRStateResponse("active", student)
			resp["qr_code"] = newQR.Code
			resp["person"] = person
			resp["expire_at"] = newQR.ExpireAt.UTC().Format(time.RFC3339)
			return nil
		})
		if errors.Is(err, retryDay) && attempt == 0 {
			continue
		}
		if err != nil {
			return nil, err
		}
		return resp, nil
	}
	return nil, errors.New("pickup qr retry exhausted")
}

// generateQRCodeToken 生成接送二维码 token。
//
// 纯随机串，不内嵌 student_id 等可枚举标识（E4）：
// 学生与接走人由后端按码查库解出，凭证本身不泄露任何 ID。
func generateQRCodeToken() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// ==================== Leaves ====================

const (
	parentLeaveMaxAttachments = 3
	// 单张附件上限 20MB，与契约一致。
	parentLeaveMaxAttachmentBytes = 20 << 20
)

// ParentLeaveAttachmentInput 请假凭证图片入参。字段与 leave_attachments 一一对应，
// 由前端上传通道返回体原样回传。
type ParentLeaveAttachmentInput struct {
	FileURL  string `json:"file_url"`
	FileType string `json:"file_type"`
	FileName string `json:"file_name"`
	FileSize int64  `json:"file_size"`
}

// ParentLeaveContactInput 接送人（选填）。
type ParentLeaveContactInput struct {
	Name  string `json:"name"`
	Phone string `json:"phone"`
}

// ParentLeaveInput 家长请假输入
type ParentLeaveInput struct {
	StudentID        uint64                       `json:"student_id"`
	LeaveType        string                       `json:"leave_type"`
	Reason           string                       `json:"reason"`
	StartDate        string                       `json:"start_date"`
	EndDate          string                       `json:"end_date"`
	Days             int                          `json:"days"`
	EmergencyContact *ParentLeaveContactInput     `json:"emergency_contact"`
	Attachments      []ParentLeaveAttachmentInput `json:"attachments"`
}

// parentLeaveStatusLabel 契约统一标签，列表与详情同源。
func parentLeaveStatusLabel(status domain.LeaveStatus) string {
	switch status {
	case domain.LeaveStatusPending:
		return "待审批"
	case domain.LeaveStatusApproved:
		return "已同意"
	case domain.LeaveStatusRejected:
		return "已拒绝"
	case domain.LeaveStatusCanceled:
		return "已取消"
	default:
		return "未知"
	}
}

func parentLeaveTypeLabel(leaveType string) string {
	switch leaveType {
	case domain.LeaveTypeSick:
		return "病假"
	case domain.LeaveTypePersonal:
		return "事假"
	default:
		return "其他"
	}
}

// normalizeParentLeaveType 只接受契约里的三种代码；未选择（空串）按 other 落库。
func normalizeParentLeaveType(raw string) (string, bool) {
	t := strings.ToLower(strings.TrimSpace(raw))
	switch t {
	case "":
		return domain.LeaveTypeOther, true
	case domain.LeaveTypeSick, domain.LeaveTypePersonal, domain.LeaveTypeOther:
		return t, true
	default:
		return "", false
	}
}

// encodeParentLeaveContact 把接送人序列化进单值列（列宽 100 字符）。
// 空输入落空串；超长直接按参数错误拒绝，避免到 MySQL 严格模式才报 500。
func encodeParentLeaveContact(input *ParentLeaveContactInput) (string, error) {
	if input == nil {
		return "", nil
	}
	name := strings.TrimSpace(input.Name)
	phone := strings.TrimSpace(input.Phone)
	if name == "" && phone == "" {
		return "", nil
	}
	b, err := json.Marshal(ParentLeaveContactInput{Name: name, Phone: phone})
	if err != nil {
		return "", err
	}
	if len([]rune(string(b))) > 100 {
		return "", ErrParentInvalidParams
	}
	return string(b), nil
}

// decodeParentLeaveContact 解析接送人列；空值或历史脏值返回 nil，不阻断详情。
func decodeParentLeaveContact(ctx context.Context, raw string) map[string]any {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil
	}
	var c ParentLeaveContactInput
	if err := json.Unmarshal([]byte(raw), &c); err != nil {
		log.L(ctx).Warn("请假接送人存储值无法解析", "error", err)
		return nil
	}
	return map[string]any{"name": c.Name, "phone": c.Phone}
}

// parentLeaveAttachments 校验并构造附件行：仅图片、最多 3 张、单张 ≤20MB。
// 任一非法整单拒绝，不写半套。
func parentLeaveAttachments(inputs []ParentLeaveAttachmentInput) ([]domain.LeaveAttachment, error) {
	if len(inputs) > parentLeaveMaxAttachments {
		return nil, ErrParentInvalidParams
	}
	list := make([]domain.LeaveAttachment, 0, len(inputs))
	for i, in := range inputs {
		url := oss.NormalizeRef(strings.TrimSpace(in.FileURL))
		fileType := strings.ToLower(strings.TrimSpace(in.FileType))
		if url == "" || fileType != "image" {
			return nil, ErrParentInvalidParams
		}
		if in.FileSize < 0 || in.FileSize > parentLeaveMaxAttachmentBytes {
			return nil, ErrParentInvalidParams
		}
		list = append(list, domain.LeaveAttachment{
			FileURL: url, FileType: fileType,
			FileName: strings.TrimSpace(in.FileName), FileSize: in.FileSize, SortNum: i,
		})
	}
	return list, nil
}

func parentLeaveMap(lr domain.LeaveRequest) map[string]any {
	student := map[string]any{"id": lr.StudentID, "name": "学生", "avatar": ""}
	if lr.Student != nil {
		student["name"] = lr.Student.Name
		student["avatar"] = lr.Student.Avatar
	}
	applicant := map[string]any{"id": lr.ApplicantID, "nickname": "家长"}
	if lr.Applicant != nil && lr.Applicant.Nickname != "" {
		applicant["nickname"] = lr.Applicant.Nickname
	}
	return map[string]any{
		"id": lr.ID, "student": student, "applicant": applicant,
		"leave_type": lr.LeaveType, "leave_type_label": parentLeaveTypeLabel(lr.LeaveType),
		"reason": lr.Reason, "start_date": lr.StartDate.Format("2006-01-02"),
		"end_date": lr.EndDate.Format("2006-01-02"), "days": lr.Days,
		"status": lr.Status, "status_label": parentLeaveStatusLabel(lr.Status),
		"review_remark": lr.ReviewRemark,
		"created_at":    lr.CreatedAt.UTC().Format(time.RFC3339),
		"reviewed_at":   formatOptionalTime(lr.ReviewedAt),
	}
}

// A dedicated request is about the selected child even when the same
// applicant has multiple children. An old application does not by itself
// confer access after the family link is removed.
func (s *ParentPortalService) applicantLeaves(ctx context.Context, pc *ParentPortalContext) *gorm.DB {
	q := s.db.WithContext(ctx).Model(&domain.LeaveRequest{}).Where("kindergarten_id = ? AND applicant_id = ?", pc.KindergartenID, pc.UserID)
	if m, ok := sessionFrom(ctx); ok {
		if m.uid != pc.UserID || m.proof.Role != domain.ClientRoleParent || m.app.KindergartenID != pc.KindergartenID || pc.CurrentStudent == nil || pc.CurrentStudent.ID == 0 {
			return q.Where("1=0")
		}
		q = q.Where(`student_id=? AND EXISTS(SELECT 1 FROM student_parents sp JOIN students st ON st.id=sp.student_id
  JOIN classes c ON c.id=st.class_id AND c.kindergarten_id=st.kindergarten_id AND c.deleted_at IS NULL AND c.status=1
  WHERE sp.student_id=leave_requests.student_id AND sp.user_id=leave_requests.applicant_id AND sp.deleted_at IS NULL
  AND st.kindergarten_id=leave_requests.kindergarten_id AND st.status=1 AND st.deleted_at IS NULL)`, pc.CurrentStudent.ID)
	}
	return q
}

// parentLeaveStats 家长全量统计（不受列表 status 筛选影响）。
func (s *ParentPortalService) parentLeaveStats(ctx context.Context, pc *ParentPortalContext) (map[string]int64, error) {
	var rows []repository.LeaveStatusCount
	err := s.applicantLeaves(ctx, pc).Select("status, COUNT(*) AS cnt").Group("status").Scan(&rows).Error
	if err != nil {
		return nil, err
	}
	stats := map[string]int64{"all": 0, "pending": 0, "approved": 0}
	for _, row := range rows {
		stats["all"] += row.Cnt
		switch row.Status {
		case domain.LeaveStatusPending:
			stats["pending"] += row.Cnt
		case domain.LeaveStatusApproved:
			stats["approved"] += row.Cnt
		}
	}
	return stats, nil
}

func (s *ParentPortalService) ListLeaves(ctx context.Context, pc *ParentPortalContext, status string, page, pageSize int) (map[string]any, error) {
	offset := (page - 1) * pageSize
	db := s.applicantLeaves(ctx, pc)
	switch status {
	case "pending":
		db = db.Where("status = ?", domain.LeaveStatusPending)
	case "approved":
		db = db.Where("status = ?", domain.LeaveStatusApproved)
	case "rejected":
		db = db.Where("status = ?", domain.LeaveStatusRejected)
	case "canceled":
		db = db.Where("status = ?", domain.LeaveStatusCanceled)
	}
	var total int64
	if err := db.Count(&total).Error; err != nil {
		return nil, err
	}
	var rows []domain.LeaveRequest
	if err := preloadSharedUsers(ctx, db.Preload("Student"), "Applicant").Order("created_at DESC, id DESC").Offset(offset).Limit(pageSize).Find(&rows).Error; err != nil {
		return nil, err
	}

	stats, err := s.parentLeaveStats(ctx, pc)
	if err != nil {
		return nil, err
	}
	var nicknames map[uint64]string
	if _, dedicated := sessionFrom(ctx); dedicated {
		err = familyLeavePeople(ctx, s.db, pc, rows)
	} else {
		reviewerIDs := make([]uint64, 0, len(rows))
		for _, r := range rows {
			if r.ReviewerID != nil {
				reviewerIDs = append(reviewerIDs, *r.ReviewerID)
			}
		}
		nicknames, err = s.leave.FindReviewerNicknames(ctx, reviewerIDs)
	}
	if err != nil {
		return nil, err
	}

	list := make([]map[string]any, len(rows))
	for i, r := range rows {
		item := parentLeaveMap(r)
		var reviewer any
		if r.ReviewerID != nil && *r.ReviewerID != 0 {
			name := nicknames[*r.ReviewerID]
			if r.Reviewer != nil {
				name = r.Reviewer.Nickname
			}
			reviewer = map[string]any{"nickname": name}
		}
		item["reviewer"] = reviewer
		list[i] = item
	}
	return map[string]any{"list": list, "stats": stats, "total": total, "page": page, "page_size": pageSize}, nil
}

// parentLeaveClassName 详情里的学生当前班级名；查不到时返回空串，不阻断详情。
func (s *ParentPortalService) parentLeaveClassName(ctx context.Context, kindergartenID, classID uint64) string {
	if classID == 0 {
		return ""
	}
	class, err := s.classes.FindByID(ctx, kindergartenID, classID)
	if err != nil {
		log.L(ctx).Warn("请假详情查班级失败", "class_id", classID, "error", err)
		return ""
	}
	if class == nil {
		return ""
	}
	return class.Name
}

func (s *ParentPortalService) GetLeave(ctx context.Context, pc *ParentPortalContext, id uint64) (map[string]any, error) {
	var lr domain.LeaveRequest
	if err := preloadSharedUsers(ctx, s.applicantLeaves(ctx, pc).Preload("Student"), "Applicant", "Reviewer").
		Where("id = ?", id).
		First(&lr).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrParentNotFound
		}
		return nil, err
	}

	if _, dedicated := sessionFrom(ctx); dedicated {
		rows := []domain.LeaveRequest{lr}
		if err := familyLeavePeople(ctx, s.db, pc, rows); err != nil {
			return nil, err
		}
		lr = rows[0]
	}
	detail := parentLeaveMap(lr)
	detail["emergency_contact"] = decodeParentLeaveContact(ctx, lr.EmergencyContact)
	var reviewer any
	if lr.Reviewer != nil {
		reviewer = map[string]any{"id": lr.Reviewer.ID, "nickname": lr.Reviewer.Nickname, "avatar": lr.Reviewer.Avatar}
	}
	detail["reviewer"] = reviewer

	var classID uint64
	if lr.Student != nil {
		classID = lr.Student.ClassID
	}
	if student, ok := detail["student"].(map[string]any); ok {
		student["class_name"] = s.parentLeaveClassName(ctx, pc.KindergartenID, classID)
	}

	atts, err := s.leave.ListAttachmentsByLeaveID(ctx, lr.ID)
	if err != nil {
		return nil, err
	}
	attachments := make([]map[string]any, 0, len(atts))
	for _, a := range atts {
		attachments = append(attachments, map[string]any{
			"id": a.ID, "file_url": a.FileURL, "file_type": a.FileType,
			"file_name": a.FileName, "file_size": a.FileSize,
		})
	}
	detail["attachments"] = attachments
	return detail, nil
}

func (s *ParentPortalService) CreateLeave(ctx context.Context, pc *ParentPortalContext, req ParentLeaveInput) (map[string]any, error) {
	if req.StudentID == 0 || strings.TrimSpace(req.Reason) == "" || req.StartDate == "" || req.EndDate == "" {
		return nil, ErrParentInvalidParams
	}
	leaveType, ok := normalizeParentLeaveType(req.LeaveType)
	if !ok {
		return nil, ErrParentInvalidParams
	}
	startDate, err := time.ParseInLocation("2006-01-02", req.StartDate, time.Local)
	if err != nil {
		return nil, ErrParentInvalidParams
	}
	endDate, err := time.ParseInLocation("2006-01-02", req.EndDate, time.Local)
	if err != nil {
		return nil, ErrParentInvalidParams
	}
	if endDate.Before(startDate) {
		return nil, ErrParentInvalidParams
	}
	emergencyContact, err := encodeParentLeaveContact(req.EmergencyContact)
	if err != nil {
		return nil, err
	}
	attachments, err := parentLeaveAttachments(req.Attachments)
	if err != nil {
		return nil, err
	}

	if _, dedicated := sessionFrom(ctx); dedicated && (pc.CurrentStudent == nil || pc.CurrentStudent.ID != req.StudentID) {
		return nil, ErrParentForbidden
	}
	// Verify student belongs to this parent
	studentFound := false
	var studentClassID uint64
	for _, s := range pc.Students {
		if s.ID == req.StudentID {
			studentFound = true
			studentClassID = s.ClassID
			break
		}
	}
	if !studentFound {
		return nil, ErrParentForbidden
	}

	days := req.Days
	if days <= 0 {
		days = int(endDate.Sub(startDate).Hours()/24) + 1
	}

	lr := &domain.LeaveRequest{
		KindergartenID: pc.KindergartenID, ClassID: studentClassID,
		StudentID: req.StudentID, ApplicantID: pc.UserID,
		LeaveType: leaveType, EmergencyContact: emergencyContact,
		Reason: strings.TrimSpace(req.Reason), StartDate: startDate, EndDate: endDate,
		Days: days, Status: domain.LeaveStatusPending,
	}
	// 请假与附件同一事务：附件非法已在上方整单拒绝，这里只保证写入原子性。
	if err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if len(attachments) > 0 {
			if err := lockParentMedia(ctx, tx, pc); err != nil {
				return err
			}
			for i, in := range req.Attachments {
				if _, ok := sessionFrom(ctx); ok {
					if pc.CurrentStudent.ID != req.StudentID {
						return ErrParentForbidden
					}
					f, err := mediaByReference(ctx, tx, pc.KindergartenID, pc.UserID, "leave", in.FileURL, "", false)
					if err != nil || f.FileType != "image" {
						return ErrParentInvalidParams
					}
					attachments[i].FileURL, attachments[i].FileSize, attachments[i].FileName = f.FileURL, f.FileSize, f.FileName
				} else if oss.ReservedPrivateRef(in.FileURL) {
					return ErrParentInvalidParams
				}
			}
		}
		if err := tx.Create(lr).Error; err != nil {
			return err
		}
		for i := range attachments {
			attachments[i].LeaveID = lr.ID
		}
		return repository.NewLeaveRepo(tx).CreateAttachments(ctx, attachments)
	}); err != nil {
		return nil, err
	}
	return map[string]any{"id": lr.ID, "status": int8(lr.Status), "status_label": parentLeaveStatusLabel(lr.Status), "created_at": lr.CreatedAt.UTC().Format(time.RFC3339)}, nil
}

func (s *ParentPortalService) UpdateLeave(ctx context.Context, pc *ParentPortalContext, id uint64, req ParentLeaveInput) error {
	var lr domain.LeaveRequest
	if err := s.applicantLeaves(ctx, pc).Where("id = ?", id).First(&lr).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrParentNotFound
		}
		return err
	}
	if lr.Status != domain.LeaveStatusPending {
		return ErrParentInvalidParams
	}
	updates := map[string]any{}
	if req.Reason != "" {
		updates["reason"] = strings.TrimSpace(req.Reason)
	}
	if req.StartDate != "" {
		if t, err := time.ParseInLocation("2006-01-02", req.StartDate, time.Local); err == nil {
			updates["start_date"] = t
		}
	}
	if req.EndDate != "" {
		if t, err := time.ParseInLocation("2006-01-02", req.EndDate, time.Local); err == nil {
			updates["end_date"] = t
		}
	}
	if req.Days > 0 {
		updates["days"] = req.Days
	}
	if len(updates) == 0 {
		return nil
	}
	if _, dedicated := sessionFrom(ctx); dedicated {
		if req.StudentID != 0 && req.StudentID != lr.StudentID {
			return ErrParentInvalidParams
		}
		res := s.applicantLeaves(ctx, pc).Where("id=? AND status=?", id, domain.LeaveStatusPending).Updates(updates)
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			var count int64
			if e := s.applicantLeaves(ctx, pc).Where("id=? AND status=?", id, domain.LeaveStatusPending).Count(&count).Error; e != nil {
				return e
			}
			if count != 1 {
				return ErrParentInvalidParams
			}
		}
		return nil
	}
	return s.db.WithContext(ctx).Model(&lr).Updates(updates).Error
}

func (s *ParentPortalService) CancelLeave(ctx context.Context, pc *ParentPortalContext, id uint64) error {
	// 条件更新一次完成鉴权 + 归属 + 状态守卫，避免先读后写被并发审批插队。
	res := s.applicantLeaves(ctx, pc).
		Where("id = ? AND status = ?", id, domain.LeaveStatusPending).
		Update("status", domain.LeaveStatusCanceled)
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected > 0 {
		return nil
	}
	// 没改到：区分「不存在/不属于我」与「状态不允许」，后者是业务错误且不落库。
	var existing domain.LeaveRequest
	err := s.applicantLeaves(ctx, pc).Where("id=?", id).First(&existing).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrParentNotFound
	}
	if err != nil {
		return err
	}
	return ErrParentLeaveNotCancelable
}

// ==================== Notices ====================

// parentNoticePreviewRunes 列表预览长度（字符数）。契约要求「一行预览」，
// 60 字约等于手机端两行；再长由前端省略号收尾。
const parentNoticePreviewRunes = 60

// parentNoticeCategoryLabel 家长端通知类型中文标签。
// noticeCategoryLabel 没有 task 分支（老师/管理端列表不展示该类型），
// 而家长端契约与设计稿都要求「任务」，这里只补这一条，其余复用同一张映射表。
func parentNoticeCategoryLabel(c domain.NoticeCategory) string {
	if c == domain.NoticeCategoryTask {
		return "任务"
	}
	return noticeCategoryLabel(c)
}

// parentNoticeContentPreview 把正文压成单行预览：所有空白（含换行）折叠成一个空格，
// 超过 maxRunes 个字符截断并加省略号。通知正文按自然段书写，直接截原串会把换行带进列表。
func parentNoticeContentPreview(s string, maxRunes int) string {
	s = strings.Join(strings.Fields(s), " ")
	if s == "" {
		return ""
	}
	r := []rune(s)
	if len(r) <= maxRunes {
		return s
	}
	return string(r[:maxRunes]) + "…"
}

// parentNoticeCreators 批量取通知作者展示字段：昵称/头像 + 在「该通知目标班」内的班级与职务。
// class_name/role 依赖「通知目标班 ∩ 作者任教班」，因此按通知索引；作者不在目标班任课时三者为空串。
// 列表、详情、首页动态流共用：一次查询取作者资料，一次查询取任教班交集，不随条目数增长。
func (s *ParentPortalService) parentNoticeCreators(
	ctx context.Context,
	pc *ParentPortalContext,
	notices []domain.Notice,
) (map[uint64]map[string]any, error) {
	out := make(map[uint64]map[string]any, len(notices))
	if len(notices) == 0 {
		return out, nil
	}
	noticeIDs := make([]uint64, 0, len(notices))
	creatorIDs := make([]uint64, 0, len(notices))
	seenCreator := make(map[uint64]struct{}, len(notices))
	for _, n := range notices {
		noticeIDs = append(noticeIDs, n.ID)
		if n.CreatorID == 0 {
			continue
		}
		if _, ok := seenCreator[n.CreatorID]; ok {
			continue
		}
		seenCreator[n.CreatorID] = struct{}{}
		creatorIDs = append(creatorIDs, n.CreatorID)
	}

	var classRows []repository.NoticeCreatorClass
	var err error
	users := make(map[uint64]domain.User, len(creatorIDs))
	_, dedicated := sessionFrom(ctx)
	if dedicated {
		users, classRows, err = familyNoticeAuthors(ctx, s.db, pc, noticeIDs, creatorIDs)
	} else if len(creatorIDs) > 0 {
		var rows []domain.User
		if err := s.db.WithContext(ctx).Select("id", "nickname", "avatar").
			Where("id IN ?", creatorIDs).Find(&rows).Error; err != nil {
			return nil, err
		}
		for _, u := range rows {
			users[u.ID] = u
		}
		classRows, err = s.notice.ListNoticeCreatorClasses(ctx, pc.KindergartenID, noticeIDs, creatorIDs)
	}
	if err != nil {
		return nil, err
	}
	type noticeCreatorKey struct{ noticeID, userID uint64 }
	// 查询已按 notice_id, class_id 升序：每个 (通知, 作者) 的第一条即稳定归属班。
	firstClass := make(map[noticeCreatorKey]repository.NoticeCreatorClass, len(classRows))
	for _, row := range classRows {
		k := noticeCreatorKey{row.NoticeID, row.UserID}
		if _, ok := firstClass[k]; ok {
			continue
		}
		firstClass[k] = row
	}

	for _, n := range notices {
		creator := map[string]any{
			"nickname": "", "avatar": "",
			"role": "", "role_label": "", "class_name": "",
		}
		cc, matched := firstClass[noticeCreatorKey{n.ID, n.CreatorID}]
		if u, ok := users[n.CreatorID]; ok && (!dedicated || matched) {
			creator["nickname"] = u.Nickname
			creator["avatar"] = u.Avatar
		}
		if matched {
			// 职务码是契约枚举（head/assistant/nursery）：库里的历史非法值（如 teacher/volunteer）
			// 不原样透传给家长端，否则客户端按枚举映射会显示成英文码；班级归属仍然真实，保留。
			switch cc.Title {
			case domain.TeacherTitleHead, domain.TeacherTitleAssistant, domain.TeacherTitleNursery:
				creator["role"] = string(cc.Title)
				creator["role_label"] = titleLabel(cc.Title)
			}
			creator["class_name"] = cc.ClassName
		}
		out[n.ID] = creator
	}
	return out, nil
}

// ParentNoticeListFilter 家长端通知列表过滤条件。
// IsRead / Pending 三态：nil 不过滤；true 只看命中的；false 只看不命中的。
type ParentNoticeListFilter struct {
	Category string
	IsRead   *bool
	Pending  *bool
}

// 家庭通知可由同园任一合法孩子的班级命中。专属请求在取数时还要复核
// 孩子与监护人、原班级的关系，避免上下文取得后解绑或调班仍然命中。
func (s *ParentPortalService) noticeFamily(ctx context.Context, pc *ParentPortalContext) (*repository.NoticeRepo, []uint64) {
	repo := s.notice
	if m, dedicated := sessionFrom(ctx); dedicated {
		if m.uid != pc.UserID || m.app.KindergartenID != pc.KindergartenID || m.proof.Role != domain.ClientRoleParent ||
			m.retryOnly || m.proof.ContactID == 0 || m.proof.AlbumReadOnly {
			return repo, nil
		}
		repo = repo.WithBoundFamily(pc.UserID, pc.Students)
	}
	classIDs := make([]uint64, len(pc.Students))
	for i, st := range pc.Students {
		classIDs[i] = st.ClassID
	}
	return repo, classIDs
}

// 专属回执与催读、撤权都先锁园所，再锁通知。若先锁通知，回执写入时
// 的授权检查可能反向等待正在催读的老师释放园锁。
func (s *ParentPortalService) lockNoticeReceipt(ctx context.Context, tx *gorm.DB, pc *ParentPortalContext, id uint64) (*domain.Notice, error) {
	if m, dedicated := sessionFrom(ctx); dedicated {
		if err := m.lockGrant(tx, pc.UserID, pc.KindergartenID, domain.ClientRoleParent); err != nil {
			if m.write != nil {
				m.write.reject(tx, err)
			}
			return nil, err
		}
	}
	repo, classIDs := s.noticeFamily(ctx, pc)
	n, err := repo.LockVisibleNoticeForParent(tx, pc.KindergartenID, id, classIDs)
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrParentNotFound
	}
	return n, err
}

// MarkNoticeRead 标记通知已读。
// 在事务内锁定 notice 行后，按详情同一口径（本园 + 已发布 + 目标班命中）校验可见性；
// 撤回与已读因此线性化，不存在校验通过后撤回仍落读记录的窗口。
func (s *ParentPortalService) MarkNoticeRead(ctx context.Context, pc *ParentPortalContext, noticeID uint64) error {
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		n, err := s.lockNoticeReceipt(ctx, tx, pc, noticeID)
		if err != nil {
			return err
		}
		if n.Status != domain.NoticeStatusPublished {
			return ErrParentNotFound
		}
		return s.notice.RecordReadLogInTx(ctx, tx, noticeID, pc.UserID)
	})
}

// ListNotices 保留原签名，等价于不带 is_read 过滤（既有调用方无需改动）。
func (s *ParentPortalService) ListNotices(ctx context.Context, pc *ParentPortalContext, category string, page, pageSize int) (map[string]any, error) {
	return s.ListNoticesFiltered(ctx, pc, ParentNoticeListFilter{Category: category}, page, pageSize)
}

func (s *ParentPortalService) ListNoticesFiltered(ctx context.Context, pc *ParentPortalContext, filter ParentNoticeListFilter, page, pageSize int) (map[string]any, error) {
	repo, classIDs := s.noticeFamily(ctx, pc)
	// 计数是全量口径：不叠加下面的 category / is_read / pending，也不受分页影响。
	counts, err := repo.NoticeFamilyCounts(ctx, pc.KindergartenID, classIDs, pc.UserID)
	if err != nil {
		return nil, err
	}
	if len(classIDs) == 0 {
		return map[string]any{
			"list": []any{}, "total": int64(0), "page": page, "page_size": pageSize,
			"pending_count": counts.Pending, "unread_count": counts.Unread,
		}, nil
	}

	// EXISTS 命中判定：任一孩子班级命中目标集即可见，一条通知只出一行（多孩合并）
	db := repo.FilterByTargetHit(s.db.WithContext(ctx).Model(&domain.Notice{}).
		Where("kindergarten_id = ? AND status = ?", pc.KindergartenID, domain.NoticeStatusPublished), classIDs)
	if filter.Category != "" {
		db = db.Where("category = ?", filter.Category)
	}
	// is_read 按「该家长在这条通知上有没有读记录」判定，与列表返回的 is_read 同源。
	if filter.IsRead != nil {
		if *filter.IsRead {
			db = db.Where("EXISTS (SELECT 1 FROM notice_read_logs rl WHERE rl.notice_id = notices.id AND rl.user_id = ? AND rl.deleted_at IS NULL)", pc.UserID)
		} else {
			db = db.Where("NOT EXISTS (SELECT 1 FROM notice_read_logs rl WHERE rl.notice_id = notices.id AND rl.user_id = ? AND rl.deleted_at IS NULL)", pc.UserID)
		}
	}
	// pending：need_confirm=true 且当前家长未确认；false 取补集（无需确认或已确认）。
	if filter.Pending != nil {
		confirmedExists := "EXISTS (SELECT 1 FROM notice_read_logs rl WHERE rl.notice_id = notices.id AND rl.user_id = ? AND rl.confirmed_at IS NOT NULL AND rl.deleted_at IS NULL)"
		if *filter.Pending {
			db = db.Where("need_confirm = ? AND NOT "+confirmedExists, true, pc.UserID)
		} else {
			db = db.Where("(need_confirm = ? OR "+confirmedExists+")", false, pc.UserID)
		}
	}

	var total int64
	if err := db.Count(&total).Error; err != nil {
		return nil, err
	}

	offset := (page - 1) * pageSize
	var rows []domain.Notice
	if err := db.Order("published_at DESC").Offset(offset).Limit(pageSize).Find(&rows).Error; err != nil {
		return nil, err
	}

	noticeIDs := make([]uint64, 0, len(rows))
	for _, n := range rows {
		noticeIDs = append(noticeIDs, n.ID)
	}
	// 作者、附件数、当前家长的读记录、作者任教班各一次批量查询：
	// 一页 20 条不能退化成 60 次查询。
	creators, err := s.parentNoticeCreators(ctx, pc, rows)
	if err != nil {
		return nil, err
	}
	attachmentCounts, err := s.notice.AttachmentCountsByNoticeIDs(ctx, noticeIDs)
	if err != nil {
		return nil, err
	}
	readLogs, err := s.notice.FindReadLogsByUserAndNoticeIDs(ctx, pc.UserID, noticeIDs)
	if err != nil {
		return nil, err
	}

	list := make([]map[string]any, len(rows))
	for i, n := range rows {
		readLog := readLogs[n.ID]
		creator := map[string]any{
			"nickname": "", "avatar": "",
			"role": "", "role_label": "", "class_name": "",
		}
		if c, ok := creators[n.ID]; ok {
			creator = c
		}
		list[i] = map[string]any{
			"id": n.ID, "category": n.Category, "category_label": parentNoticeCategoryLabel(n.Category),
			"title": n.Title,
			// 列表只承载预览；content 保留给沿用旧字段的调用方，不在此改动其语义。
			"content_preview": parentNoticeContentPreview(n.Content, parentNoticePreviewRunes),
			"content":         n.Content,
			"need_confirm":    n.NeedConfirm,
			"status":          n.Status, "published_at": formatOptionalTime(n.PublishedAt),
			"created_at": n.CreatedAt.UTC().Format(time.RFC3339),
			"is_read":    !readLog.ReadAt.IsZero(), "is_confirmed": readLog.ConfirmedAt != nil,
			"attachments_count": attachmentCounts[n.ID],
			"creator":           creator,
		}
	}
	return map[string]any{
		"list": list, "total": total, "page": page, "page_size": pageSize,
		"pending_count": counts.Pending, "unread_count": counts.Unread,
	}, nil
}

func (s *ParentPortalService) GetNotice(ctx context.Context, pc *ParentPortalContext, id uint64) (map[string]any, error) {
	repo, classIDs := s.noticeFamily(ctx, pc)
	var n domain.Notice
	q := repo.FilterByTargetHit(s.db.WithContext(ctx).
		Where("id = ? AND kindergarten_id = ? AND status IN ?", id, pc.KindergartenID, []domain.NoticeStatus{domain.NoticeStatusPublished, domain.NoticeStatusRevoked}), classIDs)
	if err := q.First(&n).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrParentNotFound
		}
		return nil, err
	}

	atts, err := s.notice.ListAttachmentsByNoticeID(ctx, n.ID)
	if err != nil {
		return nil, err
	}
	attachments := make([]map[string]any, 0, len(atts))
	for _, a := range atts {
		attachments = append(attachments, map[string]any{
			"id": a.ID, "file_url": a.FileURL, "file_type": a.FileType,
			"file_name": a.FileName, "file_size": a.FileSize,
		})
	}

	// 读记录只影响展示；查不到表示未读。其它错误必须上抛，否则数据库故障会被伪装成「未读」。
	var readLog domain.NoticeReadLog
	err = s.db.WithContext(ctx).Where("notice_id = ? AND user_id = ?", n.ID, pc.UserID).First(&readLog).Error
	if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	hasReadLog := err == nil
	isRead := hasReadLog && !readLog.ReadAt.IsZero()
	isConfirmed := hasReadLog && readLog.ConfirmedAt != nil
	var readAt, confirmedAt any
	if isRead {
		readAt = readLog.ReadAt.UTC().Format(time.RFC3339)
	}
	if isConfirmed {
		confirmedAt = readLog.ConfirmedAt.UTC().Format(time.RFC3339)
	}

	creators, err := s.parentNoticeCreators(ctx, pc, []domain.Notice{n})
	if err != nil {
		return nil, err
	}
	// 只传递本次详情的候选范围。签发附件时在园锁内重新核验原班级和监护关系。
	mediaFrom(ctx).noticeFamily = func(q *gorm.DB) *gorm.DB {
		return repo.FilterByTargetHit(q.Where("notices.id = ?", id), classIDs)
	}
	creator := map[string]any{
		"id": n.CreatorID, "nickname": "", "avatar": "",
		"role": "", "role_label": "", "class_name": "",
	}
	if c, ok := creators[n.ID]; ok {
		for k, v := range c {
			creator[k] = v
		}
	}

	return map[string]any{
		"id": n.ID, "category": n.Category, "category_label": parentNoticeCategoryLabel(n.Category),
		"title": n.Title, "content": n.Content,
		"need_confirm": n.NeedConfirm, "status": n.Status,
		"published_at": formatOptionalTime(n.PublishedAt),
		"created_at":   n.CreatedAt.UTC().Format(time.RFC3339),
		"is_read":      isRead, "is_confirmed": isConfirmed,
		"read_at": readAt, "confirmed_at": confirmedAt,
		"attachments": attachments, "creator": creator,
	}, nil
}

// ConfirmNotice 家长确认通知。
// 可见性（本园 + 目标班命中 + 已发布）与 need_confirm 都在 notice 行锁内复核，
// 撤回或改为无需确认后不得写确认记录。写入走 NoticeRepo.RecordConfirmLogInTx 的幂等 upsert
// （确认隐含已读、重复确认保留首次时间），并在同一事务内回写该家长的同通知未读消息；DB 错误原样上抛。
func (s *ParentPortalService) ConfirmNotice(ctx context.Context, pc *ParentPortalContext, id uint64) (map[string]any, error) {
	var confirmedAt time.Time
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		n, err := s.lockNoticeReceipt(ctx, tx, pc, id)
		if err != nil {
			return err
		}
		// 状态与确认要求必须在 notice 行锁内复核：撤回/改为无需确认后不得落记录。
		if n.Status != domain.NoticeStatusPublished || !n.NeedConfirm {
			return ErrParentInvalidParams
		}
		confirmedAt, err = s.notice.RecordConfirmLogInTx(ctx, tx, id, pc.UserID)
		if err != nil {
			return err
		}
		// 确认与同通知的站内提醒读态在同一事务内收口，避免列表已确认但消息仍未读。
		return repository.NewMessageRepo(tx).MarkNoticeReadByReferenceID(ctx, pc.UserID, id)
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"id": id, "is_confirmed": true, "confirmed_at": confirmedAt.UTC().Format(time.RFC3339),
	}, nil
}

// ==================== Growth Detail / Comments / Likes ====================

func (s *ParentPortalService) verifyGrowthAccess(ctx context.Context, pc *ParentPortalContext, logID uint64) (*domain.GrowthDailyLog, error) {
	if pc == nil || pc.CurrentStudent == nil || pc.CurrentStudent.ID == 0 {
		return nil, ErrParentForbidden
	}
	var log domain.GrowthDailyLog
	if err := s.db.WithContext(ctx).Where(repository.GrowthPublishedSQL).Where("id = ? AND kindergarten_id = ?", logID, pc.KindergartenID).First(&log).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrParentNotFound
		}
		return nil, err
	}
	// 详情、评论和互动都要复查仍然有效的本园家长关系。旧的上下文只限定候选，
	// 不得用曾经绑定过的孩子或转班前的班级授予访问权。
	eligible := s.db.WithContext(ctx).Model(&domain.Student{}).
		Joins("JOIN student_parents sp ON sp.student_id = students.id AND sp.user_id = ? AND sp.deleted_at IS NULL", pc.UserID).
		Joins("JOIN user_roles ur ON ur.user_id = sp.user_id AND ur.kindergarten_id = students.kindergarten_id AND ur.role = 'parent' AND ur.deleted_at IS NULL").
		Where("students.kindergarten_id = ? AND students.status <> ?", pc.KindergartenID, parentStudentStatusLeft)
	if pc.familyGrowth {
		eligible = eligible.Where("students.id IN ?", studentIDs(pc.Students))
	} else {
		eligible = eligible.Where("students.id = ?", pc.CurrentStudent.ID)
	}
	switch log.TargetType {
	case 1:
		if !log.SyncToFeed {
			return nil, ErrParentForbidden
		}
		eligible = eligible.Where("students.class_id = ?", log.ClassID)
	case 2:
		eligible = eligible.Joins("JOIN growth_log_students gls ON gls.student_id = students.id AND gls.log_id = ? AND gls.deleted_at IS NULL", logID)
	default:
		return nil, ErrParentForbidden
	}
	var count int64
	if err := eligible.Count(&count).Error; err != nil {
		return nil, err
	}
	if count == 0 {
		return nil, ErrParentForbidden
	}
	return &log, nil
}

func studentIDs(students []domain.Student) []uint64 {
	ids := make([]uint64, len(students))
	for i, s := range students {
		ids[i] = s.ID
	}
	return ids
}

// growthLogVisibilityWhere 是家长端成长记录可见性规则的唯一实现点：
// 「记录属于孩子所在班级且已同步到班级动态（target_type=1 且 sync_to_feed=1）」
// 或「记录明确发给了孩子本人（target_type=2，不受 sync_to_feed 影响）」。
// 输入学生为空时返回恒假条件；student 非 nil 时只按该学生判断。
// 纯函数形态是为了让规则本身可被单元测试直接断言。
func growthLogVisibilityWhere(kgID uint64, students []domain.Student, student *domain.Student) (string, []any) {
	if student != nil {
		return repository.GrowthPublishedSQL + " AND growth_daily_logs.kindergarten_id = ? AND ((growth_daily_logs.target_type = 1 AND growth_daily_logs.class_id = ? AND growth_daily_logs.sync_to_feed = 1) OR (growth_daily_logs.target_type = 2 AND growth_daily_logs.id IN (SELECT log_id FROM growth_log_students WHERE student_id = ? AND deleted_at IS NULL)))",
			[]any{kgID, student.ClassID, student.ID}
	}
	ids := studentIDs(students)
	if len(ids) == 0 {
		return "1 = 0", nil
	}
	classIDs := make([]uint64, 0, len(ids))
	seen := make(map[uint64]bool, len(ids))
	for _, st := range students {
		if !seen[st.ClassID] {
			seen[st.ClassID] = true
			classIDs = append(classIDs, st.ClassID)
		}
	}
	return repository.GrowthPublishedSQL + " AND growth_daily_logs.kindergarten_id = ? AND ((growth_daily_logs.target_type = 1 AND growth_daily_logs.class_id IN ? AND growth_daily_logs.sync_to_feed = 1) OR (growth_daily_logs.target_type = 2 AND growth_daily_logs.id IN (SELECT log_id FROM growth_log_students WHERE student_id IN ? AND deleted_at IS NULL)))",
		[]any{kgID, classIDs, ids}
}

func (s *ParentPortalService) GrowthFeedDetail(ctx context.Context, pc *ParentPortalContext, logID uint64) (map[string]any, error) {
	log, err := s.verifyGrowthAccess(ctx, pc, logID)
	if err != nil {
		return nil, err
	}

	m := map[string]any{
		"id": log.ID, "date": log.Date.Format("2006-01-02"), "target_type": log.TargetType,
		"content": log.Content, "performance_tags": splitPerformanceTags(log.PerformanceTags),
		"breakfast_rating": log.BreakfastRating, "lunch_rating": log.LunchRating,
		"dinner_rating": log.DinnerRating, "nap_duration": log.NapDuration,
		"sleep_quality": log.SleepQuality, "morning_mood": log.MorningMood,
		"afternoon_mood": log.AfternoonMood, "sync_to_feed": log.SyncToFeed,
		"created_at": log.CreatedAt.UTC().Format(time.RFC3339),
	}

	// 家长只能看到当前孩子。查询时复核绑定，避免暴露其他收件人或已解绑孩子的资料。
	if log.TargetType == 2 {
		var linked []domain.Student
		if pc.CurrentStudent != nil {
			if err := s.db.WithContext(ctx).
				Select("students.id, students.name, students.avatar").
				Joins("INNER JOIN growth_log_students gls ON gls.student_id = students.id AND gls.log_id = ? AND gls.deleted_at IS NULL", logID).
				Joins("INNER JOIN student_parents sp ON sp.student_id = students.id AND sp.user_id = ? AND sp.deleted_at IS NULL", pc.UserID).
				Where("students.id = ? AND students.kindergarten_id = ?", pc.CurrentStudent.ID, pc.KindergartenID).
				Find(&linked).Error; err != nil {
				return nil, err
			}
		}
		rs := make([]map[string]any, 0, len(linked))
		for _, st := range linked {
			rs = append(rs, map[string]any{"id": st.ID, "name": st.Name, "avatar": st.Avatar})
		}
		m["related_students"] = rs
	}

	// 徽章：本条记录是当前孩子某次获奖的见证时才有
	if pc.CurrentStudent != nil {
		var g domain.StudentAchievement
		err := s.db.WithContext(ctx).
			Where("student_id = ? AND log_id = ?", pc.CurrentStudent.ID, logID).
			First(&g).Error
		if err == nil {
			var a domain.Achievement
			if err := s.db.WithContext(ctx).First(&a, g.AchievementID).Error; err == nil {
				m["badge"] = toBadge(a)
			}
		} else if !errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, err
		}
	}

	if _, dedicated := sessionFrom(ctx); dedicated {
		rows := []domain.GrowthDailyLog{*log}
		if err := familyGrowthCreators(ctx, s.db, pc, rows); err != nil {
			return nil, err
		}
		log.Creator = rows[0].Creator
	} else {
		var creator domain.User
		if err := s.db.WithContext(ctx).First(&creator, log.CreatorID).Error; err == nil {
			log.Creator = &creator
		}
	}
	if creator := log.Creator; creator != nil {
		m["creator"] = map[string]any{"id": creator.ID, "nickname": creator.Nickname, "avatar": creator.Avatar}
	}

	var media []domain.GrowthMedia
	if err := s.db.WithContext(ctx).Scopes(parentGrowthPhotoScope(pc)).Where("log_id = ?", logID).Order("sort_num ASC, id ASC").Find(&media).Error; err != nil {
		return nil, err
	}
	mediaIDs := make([]uint64, 0, len(media))
	for _, md := range media {
		mediaIDs = append(mediaIDs, md.ID)
	}
	confirmedByMedia, err := s.confirmedMediaStudents(ctx, mediaIDs)
	if err != nil {
		return nil, err
	}
	m["media"] = toFeedMedia(parentSoloPhotos(media, confirmedByMedia, pc.CurrentStudent), confirmedByMedia)

	var likesCount int64
	s.db.WithContext(ctx).Model(&domain.GrowthLike{}).Where("log_id = ?", logID).Count(&likesCount)
	var myLike int64
	s.db.WithContext(ctx).Model(&domain.GrowthLike{}).Where("log_id = ? AND user_id = ?", logID, pc.UserID).Count(&myLike)
	m["likes_count"] = likesCount
	m["is_liked"] = myLike > 0

	var commentsCount int64
	s.db.WithContext(ctx).Model(&domain.GrowthComment{}).Where("log_id = ?", logID).Count(&commentsCount)
	m["comments_count"] = commentsCount

	return m, nil
}

func (s *ParentPortalService) LikeGrowth(ctx context.Context, pc *ParentPortalContext, logID uint64) (map[string]any, error) {
	if _, err := s.verifyGrowthAccess(ctx, pc, logID); err != nil {
		return nil, err
	}
	// growth_likes 是软删除模型，而唯一索引 idx_log_user(log_id, user_id) 不含
	// deleted_at —— 取消点赞留下的软删行会占住唯一键，直接 Create 会撞键失败。
	// 所以先 Unscoped 查（含软删行）：软删的就地复活，查不到才插入。
	// 写入错误必须向上抛：此前忽略 Create 错误，接口会返回 is_liked:true 而库里没有行。
	var existing domain.GrowthLike
	err := s.db.WithContext(ctx).Unscoped().
		Where("log_id = ? AND user_id = ?", logID, pc.UserID).First(&existing).Error
	switch {
	case errors.Is(err, gorm.ErrRecordNotFound):
		// 并发双击时两个请求都会查不到行，唯一索引 idx_log_user 只允许一个 Create 成功；
		// 点赞本身幂等，撞键说明对方已写入，不能把「点赞失败」抛给客户端。
		if e := s.db.WithContext(ctx).Clauses(clause.OnConflict{DoNothing: true}).
			Create(&domain.GrowthLike{LogID: logID, UserID: pc.UserID}).Error; e != nil {
			return nil, e
		}
	case err != nil:
		return nil, err
	case existing.DeletedAt.Valid:
		if e := s.db.WithContext(ctx).Unscoped().Model(&existing).
			Update("deleted_at", nil).Error; e != nil {
			return nil, e
		}
	}
	var count int64
	if e := s.db.WithContext(ctx).Model(&domain.GrowthLike{}).Where("log_id = ?", logID).Count(&count).Error; e != nil {
		return nil, e
	}
	return map[string]any{"is_liked": true, "likes_count": count}, nil
}

func (s *ParentPortalService) UnlikeGrowth(ctx context.Context, pc *ParentPortalContext, logID uint64) (map[string]any, error) {
	if _, err := s.verifyGrowthAccess(ctx, pc, logID); err != nil {
		return nil, err
	}
	// 硬删：点赞没有审计价值；留软删行只会占住 idx_log_user 唯一键（见 LikeGrowth）。
	if e := s.db.WithContext(ctx).Unscoped().
		Where("log_id = ? AND user_id = ?", logID, pc.UserID).
		Delete(&domain.GrowthLike{}).Error; e != nil {
		return nil, e
	}
	var count int64
	if e := s.db.WithContext(ctx).Model(&domain.GrowthLike{}).Where("log_id = ?", logID).Count(&count).Error; e != nil {
		return nil, e
	}
	return map[string]any{"is_liked": false, "likes_count": count}, nil
}

// commentAuthor 是评论作者在「这条记录」语境下的家长身份。
// 教师/员工没有 StudentParent 行，按契约省略这些字段（不报错）。
type commentAuthor struct {
	Relation    string
	StudentName string
}

// commentAuthorExtras 批量解析评论作者与孩子的家长关系。老师端与家长端共用。
//
// 一个家长可能关联多个孩子，关系必须取「与这条记录相关」的那个：个体记录优先取
// 记录点名到的孩子，全班记录优先取同班孩子，避免把 B 班孩子的称呼安到 A 班记录上。
func commentAuthorExtras(
	ctx context.Context, db *gorm.DB, kgID uint64, log *domain.GrowthDailyLog, userIDs []uint64,
) (map[uint64]commentAuthor, error) {
	extras := make(map[uint64]commentAuthor, len(userIDs))
	if len(userIDs) == 0 {
		return extras, nil
	}
	linked := make(map[uint64]bool)
	if log.TargetType == 2 {
		var links []domain.GrowthLogStudent
		if err := db.WithContext(ctx).Where("log_id = ?", log.ID).Find(&links).Error; err != nil {
			return nil, err
		}
		for _, l := range links {
			linked[l.StudentID] = true
		}
	}
	var rows []struct {
		UserID      uint64
		StudentID   uint64
		StudentName string
		ClassID     uint64
		Relation    string
	}
	if err := db.WithContext(ctx).Table("student_parents").
		Select("student_parents.user_id, student_parents.student_id, students.name AS student_name, students.class_id, student_parents.relation").
		Joins("JOIN students ON students.id = student_parents.student_id").
		Where("student_parents.deleted_at IS NULL AND students.deleted_at IS NULL").
		Where("student_parents.user_id IN ? AND students.kindergarten_id = ?", userIDs, kgID).
		Order("student_parents.is_primary DESC, student_parents.id ASC").
		Scan(&rows).Error; err != nil {
		return nil, err
	}
	// 每个作者保留匹配度最高的一条；同分保留先出现的（is_primary 优先）。
	best := make(map[uint64]int, len(userIDs))
	for _, r := range rows {
		score := 0
		if r.ClassID == log.ClassID {
			score = 1
		}
		if linked[r.StudentID] {
			score = 2
		}
		if cur, ok := best[r.UserID]; ok && cur >= score {
			continue
		}
		best[r.UserID] = score
		extras[r.UserID] = commentAuthor{Relation: r.Relation, StudentName: r.StudentName}
	}
	return extras, nil
}

// topAncestorID 沿 parent_id 上溯到本记录内的顶层评论。
// 链路断裂（父评论已删/不在结果集）或出现环时返回 0，调用方按孤立评论处理。
func topAncestorID(c domain.GrowthComment, byID map[uint64]domain.GrowthComment) uint64 {
	seen := map[uint64]bool{c.ID: true}
	cur := c
	for cur.ParentID != nil {
		parent, ok := byID[*cur.ParentID]
		if !ok || seen[parent.ID] {
			return 0
		}
		if parent.ParentID == nil {
			return parent.ID
		}
		seen[parent.ID] = true
		cur = parent
	}
	return c.ID
}

// buildCommentTree 把平铺的评论行组装成「顶层 + 一层 replies」，老师端与家长端共用。
// 多级回复归属到最近的顶层祖先，否则只渲染一层的客户端会把它当孤儿丢掉；
// 父评论不在本记录（被删/脏数据）时提升为顶层，宁可位置不准也不丢评论。
func buildCommentTree(rows []domain.GrowthComment, build func(domain.GrowthComment) map[string]any) []map[string]any {
	byID := make(map[uint64]domain.GrowthComment, len(rows))
	for _, r := range rows {
		byID[r.ID] = r
	}
	topIndex := make(map[uint64]int, len(rows))
	list := make([]map[string]any, 0, len(rows))
	for _, r := range rows {
		if r.ParentID != nil {
			continue
		}
		topIndex[r.ID] = len(list)
		item := build(r)
		item["replies"] = make([]map[string]any, 0)
		list = append(list, item)
	}
	orphans := make([]map[string]any, 0)
	for _, r := range rows {
		if r.ParentID == nil {
			continue
		}
		if idx, ok := topIndex[topAncestorID(r, byID)]; ok {
			item := list[idx]
			item["replies"] = append(item["replies"].([]map[string]any), build(r))
			continue
		}
		item := build(r)
		item["replies"] = make([]map[string]any, 0)
		orphans = append(orphans, item)
	}
	return append(list, orphans...)
}

// commentPageWindow 计算顶层评论的分页窗口。page 极大时 (page-1)*pageSize 会溢出为负数，
// 必须先做除法判断是否已越过最后一页，再相乘——这样乘法只会在页内发生，不会溢出。
// 返回值始终落在 [0,total]，越界页得到空窗口（start==end==total）。
func commentPageWindow(page, pageSize, total int) (start, end int) {
	if page < 1 {
		page = 1
	}
	if pageSize < 1 {
		pageSize = 20
	}
	if total < 0 {
		total = 0
	}
	// 页数用整除向上取整，避免 total+pageSize-1 在极端 pageSize 下溢出。
	pages := total / pageSize
	if total%pageSize != 0 {
		pages++
	}
	if page-1 >= pages {
		return total, total
	}
	start = (page - 1) * pageSize
	end = start + pageSize
	if end > total {
		end = total
	}
	return start, end
}

func (s *ParentPortalService) ListGrowthComments(ctx context.Context, pc *ParentPortalContext, logID uint64, page, pageSize int) (map[string]any, error) {
	log, err := s.verifyGrowthAccess(ctx, pc, logID)
	if err != nil {
		return nil, err
	}
	var rows []domain.GrowthComment
	if err := preloadSharedUsers(ctx, s.db.WithContext(ctx), "User").Where("log_id = ?", logID).
		Order("created_at ASC, id ASC").Find(&rows).Error; err != nil {
		return nil, err
	}

	userIDs := make([]uint64, 0, len(rows))
	seenUser := make(map[uint64]bool, len(rows))
	for _, r := range rows {
		if !seenUser[r.UserID] {
			seenUser[r.UserID] = true
			userIDs = append(userIDs, r.UserID)
		}
	}
	var extras map[uint64]commentAuthor
	if _, dedicated := sessionFrom(ctx); dedicated {
		extras, err = familyCommentAuthors(ctx, s.db, pc, log, rows, userIDs)
	} else {
		extras, err = commentAuthorExtras(ctx, s.db, pc.KindergartenID, log, userIDs)
	}
	if err != nil {
		return nil, err
	}

	buildUser := func(r domain.GrowthComment) map[string]any {
		u := map[string]any{}
		if r.User != nil {
			u = map[string]any{"id": r.User.ID, "nickname": r.User.Nickname, "avatar": r.User.Avatar}
		}
		if ex, ok := extras[r.UserID]; ok && ex.Relation != "" {
			u["relation"] = ex.Relation
			if ex.StudentName != "" {
				u["student_name"] = ex.StudentName
			}
		}
		return u
	}
	build := func(r domain.GrowthComment) map[string]any {
		return map[string]any{
			"id": r.ID, "content": r.Content, "parent_id": r.ParentID,
			"user": buildUser(r), "created_at": r.CreatedAt.UTC().Format(time.RFC3339),
		}
	}

	// 顶层 + 一层 replies（契约如此）。多级回复归属到最近的顶层祖先，
	// 否则只渲染一层的家长端会把它当孤儿丢掉。
	// 分页只切顶层：replies 随所属顶层返回；孤立回复已被提升为顶层，一并计入分页。
	all := buildCommentTree(rows, build)
	rootTotal := len(all)
	start, end := commentPageWindow(page, pageSize, rootTotal)
	return map[string]any{
		"list": all[start:end], "total": len(rows),
		"root_total": rootTotal, "has_more": end < rootTotal,
	}, nil
}

func (s *ParentPortalService) CreateGrowthComment(ctx context.Context, pc *ParentPortalContext, logID uint64, content string, parentID *uint64) (map[string]any, error) {
	if strings.TrimSpace(content) == "" {
		return nil, ErrParentInvalidParams
	}
	if _, err := s.verifyGrowthAccess(ctx, pc, logID); err != nil {
		return nil, err
	}
	row := &domain.GrowthComment{LogID: logID, UserID: pc.UserID, Content: strings.TrimSpace(content)}
	if parentID != nil {
		row.ParentID = parentID
	}
	if err := s.db.WithContext(ctx).Create(row).Error; err != nil {
		return nil, err
	}
	return map[string]any{"id": row.ID, "created_at": row.CreatedAt.UTC().Format(time.RFC3339)}, nil
}

// albumMediaRow 是相册查询的扁平投影：媒体字段 + 所属记录的日期。
// 相册按「记录所属日期」归月与分组（契约 group.date），而不是上传时刻——
// 照片补传到几周前的记录上，仍应出现在活动当天，而不是上传当天。
type albumMediaRow struct {
	ID         uint64
	FileURL    string
	ThumbURL   string
	FileType   string
	Duration   int
	LogID      uint64
	AlbumID    uint64
	Source     string
	TargetType int8
	LogDate    time.Time
	CreatedAt  time.Time
}

func (s *ParentPortalService) ListGrowthMedia(ctx context.Context, pc *ParentPortalContext, year, month int) (map[string]any, error) {
	if pc == nil || pc.CurrentStudent == nil {
		return nil, ErrParentForbidden
	}
	if (year == 0) != (month == 0) || year < 0 || month < 0 || month > 12 {
		return nil, ErrParentInvalidParams
	}

	now := time.Now()
	if s.mediaClock != nil {
		now = s.mediaClock()
	}
	semesterStart, semesterEnd, hasSemester, err := s.mediaSemesterRange(ctx, pc.KindergartenID, now)
	if err != nil {
		return nil, err
	}
	explicitMonth := year > 0 && month > 0
	var monthStart, monthEnd time.Time
	if explicitMonth {
		monthStart = time.Date(year, time.Month(month), 1, 0, 0, 0, 0, time.Local)
		monthEnd = monthStart.AddDate(0, 1, 0)
	}
	// 可见性按**当前孩子**收缩：多孩家庭的相册不能混入另一个孩子的照片。
	visWhere, visArgs := growthLogVisibilityWhere(pc.KindergartenID, nil, pc.CurrentStudent)
	q := s.db.WithContext(ctx).Table("growth_media").
		Select("growth_media.id AS id, growth_media.file_url AS file_url, growth_media.thumb_url AS thumb_url, "+
			"growth_media.file_type AS file_type, growth_media.duration AS duration, growth_media.log_id AS log_id, "+
			"growth_daily_logs.target_type AS target_type, growth_daily_logs.date AS log_date, growth_media.created_at AS created_at").
		Joins("JOIN growth_daily_logs ON growth_daily_logs.id = growth_media.log_id").
		Where("growth_media.deleted_at IS NULL AND growth_daily_logs.deleted_at IS NULL").
		Scopes(parentGrowthPhotoScope(pc)).
		Where(visWhere, visArgs...)
	if hasSemester && explicitMonth {
		// 旧客户端可查询当前学期之外的历史月份；同时保留当前学期全量 summary 所需数据。
		q = q.Where("(growth_daily_logs.date >= ? AND growth_daily_logs.date < ?) OR "+
			"(growth_daily_logs.date >= ? AND growth_daily_logs.date < ?)",
			semesterStart, semesterEnd, monthStart, monthEnd)
	} else if hasSemester {
		q = q.Where("growth_daily_logs.date >= ? AND growth_daily_logs.date < ?", semesterStart, semesterEnd)
	}
	var growthRows []albumMediaRow
	if err := q.Order("growth_daily_logs.date DESC, growth_media.created_at DESC, growth_media.id DESC").
		Scan(&growthRows).Error; err != nil {
		return nil, err
	}

	mediaIDs := make([]uint64, 0, len(growthRows))
	for _, row := range growthRows {
		mediaIDs = append(mediaIDs, row.ID)
	}
	confirmedByMedia, err := s.confirmedMediaStudents(ctx, mediaIDs)
	if err != nil {
		return nil, err
	}
	rows := make([]albumMediaRow, 0, len(growthRows))
	for _, row := range growthRows {
		row.Source = "growth"
		if !parentSoloPhotoAllowed(confirmedByMedia[row.ID], pc.CurrentStudent) {
			continue
		}
		if row.TargetType != 1 && row.TargetType != 2 {
			continue
		}
		rows = append(rows, row)
	}

	albumRanges := make([][2]time.Time, 0, 2)
	if hasSemester {
		albumRanges = append(albumRanges, [2]time.Time{semesterStart, semesterEnd})
		if explicitMonth {
			albumRanges = append(albumRanges, [2]time.Time{monthStart, monthEnd})
		}
	}
	// /parent/growth/album 的路由门禁只校验 growth；班级相册照片必须再按 album
	// 的读授权过滤。到期只读仍允许读，未购买或授权判定失败时不得聚合。
	if s.entitlements != nil {
		decision, err := s.entitlements.Decide(ctx, pc.KindergartenID, "album", false)
		if err != nil {
			return nil, err
		}
		if decision.Allowed {
			classAlbumRows, err := s.listClassAlbumMediaForStudent(ctx, pc, albumRanges)
			if err != nil {
				return nil, err
			}
			rows = append(rows, classAlbumRows...)
		}
	}

	summaryRows := rows
	if hasSemester {
		summaryRows = make([]albumMediaRow, 0, len(rows))
		for _, row := range rows {
			if !row.LogDate.Before(semesterStart) && row.LogDate.Before(semesterEnd) {
				summaryRows = append(summaryRows, row)
			}
		}
	}
	summaryRows = dedupeAlbumMediaRows(summaryRows)
	summary := map[string]any{"photos": 0, "videos": 0}
	for _, row := range summaryRows {
		switch row.FileType {
		case "video":
			summary["videos"] = summary["videos"].(int) + 1
		default:
			summary["photos"] = summary["photos"].(int) + 1
		}
	}

	filtered := rows
	if explicitMonth {
		filtered = make([]albumMediaRow, 0, len(rows))
		for _, row := range rows {
			if !row.LogDate.Before(monthStart) && row.LogDate.Before(monthEnd) {
				filtered = append(filtered, row)
			}
		}
	}
	filtered = dedupeAlbumMediaRows(filtered)
	sort.SliceStable(filtered, func(i, j int) bool {
		if !filtered[i].LogDate.Equal(filtered[j].LogDate) {
			return filtered[i].LogDate.After(filtered[j].LogDate)
		}
		if filtered[i].Source != filtered[j].Source {
			return filtered[i].Source == "growth"
		}
		if !filtered[i].CreatedAt.Equal(filtered[j].CreatedAt) {
			return filtered[i].CreatedAt.After(filtered[j].CreatedAt)
		}
		return filtered[i].ID > filtered[j].ID
	})

	// 契约：groups[].date（YYYY-MM-DD）+ groups[].media[]，组内最新在前。
	groups := make([]map[string]any, 0)
	for _, r := range filtered {
		date := r.LogDate.Format("2006-01-02")
		var group map[string]any
		if n := len(groups); n > 0 && groups[n-1]["date"] == date {
			group = groups[n-1]
		}
		if group == nil {
			group = map[string]any{"date": date, "media": make([]map[string]any, 0)}
			groups = append(groups, group)
		}
		item := map[string]any{
			"id": r.ID, "file_url": r.FileURL, "thumb_url": r.ThumbURL,
			"file_type": r.FileType, "duration": r.Duration, "source": r.Source,
		}
		if r.Source == "class_album" {
			item["album_id"] = r.AlbumID
		} else {
			item["log_id"] = r.LogID
			ids := confirmedByMedia[r.ID]
			if ids == nil {
				ids = []uint64{}
			}
			item["student_ids"] = ids
		}
		group["media"] = append(group["media"].([]map[string]any), item)
	}
	return map[string]any{
		"year": year, "month": month, "groups": groups, "total": len(filtered),
		"album_summary": summary,
	}, nil
}

// dedupeAlbumMediaRows 以文件 URL 去重同一照片在成长记录与班级相册中的重复引用；
// 空 URL 时退回来源 + ID，避免把不同媒体误合并。成长记录优先于班级相册。
func dedupeAlbumMediaRows(rows []albumMediaRow) []albumMediaRow {
	out := make([]albumMediaRow, 0, len(rows))
	seen := make(map[string]bool, len(rows))
	for _, row := range rows {
		key := row.Source + ":" + fmt.Sprintf("%d", row.ID)
		if url := strings.TrimSpace(row.FileURL); url != "" {
			key = "url:" + url
		}
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, row)
	}
	return out
}

// mediaSemesterRange 返回覆盖当前日期的学期半开区间。学年是否 is_current 只是排序 hint，
// 不能覆盖日期事实：上一学年忘记取消标记时，仍须回退全量可读，避免把当前媒体裁成空。
// 未配置学年或没有任何学期覆盖当前日期时返回 hasSemester=false。
func (s *ParentPortalService) mediaSemesterRange(
	ctx context.Context,
	kindergartenID uint64,
	now time.Time,
) (time.Time, time.Time, bool, error) {
	years, err := repository.NewAcademicYearRepo(s.db).ListByKindergarten(ctx, kindergartenID)
	if err != nil {
		return time.Time{}, time.Time{}, false, err
	}
	if len(years) == 0 {
		return time.Time{}, time.Time{}, false, nil
	}

	semester := ""
	if setting, err := repository.NewKindergartenAppSettingRepo(s.db).FindByKindergartenID(ctx, kindergartenID); err != nil {
		return time.Time{}, time.Time{}, false, err
	} else if setting != nil {
		semester = strings.TrimSpace(setting.CurrentSemester)
	}

	for i := range years {
		year := &years[i]
		fallStart, fallEnd, fallOK := parseMediaSemesterRange(year.SemesterFallStart, year.SemesterFallEnd)
		springStart, springEnd, springOK := parseMediaSemesterRange(year.SemesterSpringStart, year.SemesterSpringEnd)
		fallContainsNow := fallOK && !now.Before(fallStart) && now.Before(fallEnd.AddDate(0, 0, 1))
		springContainsNow := springOK && !now.Before(springStart) && now.Before(springEnd.AddDate(0, 0, 1))
		if !fallContainsNow && !springContainsNow {
			continue
		}
		switch {
		case semester == "fall" && fallContainsNow:
			return fallStart, fallEnd.AddDate(0, 0, 1), true, nil
		case semester == "spring" && springContainsNow:
			return springStart, springEnd.AddDate(0, 0, 1), true, nil
		case fallContainsNow:
			return fallStart, fallEnd.AddDate(0, 0, 1), true, nil
		case springContainsNow:
			return springStart, springEnd.AddDate(0, 0, 1), true, nil
		}
	}
	return time.Time{}, time.Time{}, false, nil
}

func parseMediaSemesterRange(startRaw, endRaw string) (time.Time, time.Time, bool) {
	start, err := time.ParseInLocation("2006-01-02", strings.TrimSpace(startRaw), time.Local)
	if err != nil {
		return time.Time{}, time.Time{}, false
	}
	end, err := time.ParseInLocation("2006-01-02", strings.TrimSpace(endRaw), time.Local)
	if err != nil || !end.After(start) {
		return time.Time{}, time.Time{}, false
	}
	return start, end, true
}

// reportPeriod 是报告统计周期的半开区间 [Start, EndExcl)，按 time.Local 计算。
type reportPeriod struct {
	Type    string
	Start   time.Time
	EndExcl time.Time
}

func (p reportPeriod) endDate() time.Time { return p.EndExcl.AddDate(0, 0, -1) }

func (p reportPeriod) toMap() map[string]any {
	return map[string]any{
		"type":       p.Type,
		"start_date": p.Start.Format("2006-01-02"),
		"end_date":   p.endDate().Format("2006-01-02"),
	}
}

// resolveGrowthReportPeriod 把 type + date 解析成报告周期。
// date 缺省为今天；term 必须命中 academic_years 的学期区间——没有配置就报参数错误，
// 不臆造「整学年」之类的日期范围。
func (s *ParentPortalService) resolveGrowthReportPeriod(ctx context.Context, kgID uint64, reportType, dateStr string) (reportPeriod, error) {
	reportType = strings.TrimSpace(reportType)
	if reportType != "weekly" && reportType != "monthly" && reportType != "term" {
		return reportPeriod{}, ErrParentReportPeriod
	}

	day := time.Now().In(time.Local)
	if dateStr = strings.TrimSpace(dateStr); dateStr != "" {
		parsed, err := time.ParseInLocation("2006-01-02", dateStr, time.Local)
		if err != nil {
			return reportPeriod{}, ErrParentReportPeriod
		}
		day = parsed
	}
	day = time.Date(day.Year(), day.Month(), day.Day(), 0, 0, 0, 0, time.Local)

	switch reportType {
	case "weekly":
		offset := (int(day.Weekday()) + 6) % 7 // 周一作为一周起点
		start := day.AddDate(0, 0, -offset)
		return reportPeriod{Type: "weekly", Start: start, EndExcl: start.AddDate(0, 0, 7)}, nil
	case "monthly":
		start := time.Date(day.Year(), day.Month(), 1, 0, 0, 0, 0, time.Local)
		return reportPeriod{Type: "monthly", Start: start, EndExcl: start.AddDate(0, 1, 0)}, nil
	default:
		return s.resolveTermPeriod(ctx, kgID, day)
	}
}

func (s *ParentPortalService) resolveTermPeriod(ctx context.Context, kgID uint64, day time.Time) (reportPeriod, error) {
	// 同一天可能被多个学年覆盖（历史配置残留）：当前学年优先，避免旧配置抢先命中。
	var years []domain.AcademicYear
	if err := s.db.WithContext(ctx).
		Where("kindergarten_id = ?", kgID).
		Order("is_current DESC, id DESC").
		Find(&years).Error; err != nil {
		return reportPeriod{}, err
	}
	for _, y := range years {
		for _, span := range [][2]string{
			{y.SemesterSpringStart, y.SemesterSpringEnd},
			{y.SemesterFallStart, y.SemesterFallEnd},
		} {
			start, errStart := time.ParseInLocation("2006-01-02", strings.TrimSpace(span[0]), time.Local)
			end, errEnd := time.ParseInLocation("2006-01-02", strings.TrimSpace(span[1]), time.Local)
			if errStart != nil || errEnd != nil || end.Before(start) {
				continue
			}
			if !day.Before(start) && !day.After(end) {
				return reportPeriod{Type: "term", Start: start, EndExcl: end.AddDate(0, 0, 1)}, nil
			}
		}
	}
	return reportPeriod{}, ErrParentReportPeriod
}

type growthReportStats struct {
	PresentDays       int64
	LeaveDays         int64
	TotalDays         int64
	PointsEarned      int64
	TasksCompleted    int64
	TasksTotal        int64
	GrowthRecordCount int64
}

// growthReportStats 按周期实时聚合四格。口径见 openspec/changes/growth-report-stats/design.md D2。
func (s *ParentPortalService) growthReportStats(ctx context.Context, pc *ParentPortalContext, target *domain.Student, period reportPeriod) (growthReportStats, error) {
	var out growthReportStats
	db := s.db.WithContext(ctx)

	classAttendance := func() *gorm.DB {
		return db.Model(&domain.Attendance{}).
			Where("kindergarten_id = ?", pc.KindergartenID).
			Where("date >= ? AND date < ?", period.Start, period.EndExcl)
	}
	// 分母是班级实际产生考勤记录的天数，不是校历应到天数：老师没记考勤的日子无从
	// 判断孩子是否到园，计入分母会把正常出勤统计成缺勤。
	if err := classAttendance().Where("class_id = ?", target.ClassID).
		Distinct("date").Count(&out.TotalDays).Error; err != nil {
		return out, err
	}
	if err := classAttendance().
		Where("student_id = ? AND status IN ?", target.ID,
			[]domain.AttendanceStatus{domain.AttendancePresent, domain.AttendanceLate}).
		Distinct("date").Count(&out.PresentDays).Error; err != nil {
		return out, err
	}
	if err := classAttendance().
		Where("student_id = ? AND status = ?", target.ID, domain.AttendanceLeave).
		Distinct("date").Count(&out.LeaveDays).Error; err != nil {
		return out, err
	}

	// 「获得积分」只算正向流水；扣减流水不改写这一格的语义。
	if err := db.Model(&domain.PointTransaction{}).
		Where("student_id = ? AND points > 0", target.ID).
		Where("created_at >= ? AND created_at < ?", period.Start, period.EndExcl).
		Select("COALESCE(SUM(points), 0)").Scan(&out.PointsEarned).Error; err != nil {
		return out, err
	}

	// 任务口径与家长端任务列表一致：班级任务 + 只发给这个孩子的个体任务。
	// 分子限定在这个任务集合内，避免周期前发布、本周期打卡的任务把完成数顶到分母之上。
	taskScope := db.Model(&domain.ParentTask{}).
		Where("kindergarten_id = ? AND ((target_student_id = 0 AND class_id = ?) OR target_student_id = ?)",
			pc.KindergartenID, target.ClassID, target.ID).
		Where("start_date >= ? AND start_date < ?", period.Start, period.EndExcl)
	if err := taskScope.Count(&out.TasksTotal).Error; err != nil {
		return out, err
	}
	if err := db.Model(&domain.TaskCheckIn{}).
		Where("student_id = ?", target.ID).
		Where("task_id IN (?)", db.Model(&domain.ParentTask{}).Select("id").
			Where("kindergarten_id = ? AND ((target_student_id = 0 AND class_id = ?) OR target_student_id = ?)",
				pc.KindergartenID, target.ClassID, target.ID).
			Where("start_date >= ? AND start_date < ?", period.Start, period.EndExcl)).
		Distinct("task_id").Count(&out.TasksCompleted).Error; err != nil {
		return out, err
	}

	// 可见性必须复用 growthLogVisibilityWhere，不能在这里另写一套规则。
	visWhere, visArgs := growthLogVisibilityWhere(pc.KindergartenID, nil, target)
	if err := db.Model(&domain.GrowthDailyLog{}).
		Where(visWhere, visArgs...).
		Where("growth_daily_logs.date >= ? AND growth_daily_logs.date < ?", period.Start, period.EndExcl).
		Count(&out.GrowthRecordCount).Error; err != nil {
		return out, err
	}
	return out, nil
}

// attendanceRate 返回整数百分比；契约规定分母为 0 时是 "0%"。
func attendanceRate(present, total int64) string {
	if total <= 0 {
		return "0%"
	}
	pct := (present*100 + total/2) / total
	return fmt.Sprintf("%d%%", pct)
}

func (s *ParentPortalService) GetGrowthReport(ctx context.Context, pc *ParentPortalContext, studentID uint64, reportType, reportDate string) (map[string]any, error) {
	// 归属校验：请求的孩子必须在家长的孩子名单内（白名单前置，越权请求不触碰数据）
	var target *domain.Student
	if studentID == 0 {
		if pc.CurrentStudent == nil {
			return nil, ErrParentInvalidParams
		}
		target = pc.CurrentStudent
	} else {
		for i := range pc.Students {
			if pc.Students[i].ID == studentID {
				target = &pc.Students[i]
				break
			}
		}
		if target == nil {
			return nil, ErrParentForbidden
		}
	}

	period, err := s.resolveGrowthReportPeriod(ctx, pc.KindergartenID, reportType, reportDate)
	if err != nil {
		return nil, err
	}
	stats, err := s.growthReportStats(ctx, pc, target, period)
	if err != nil {
		return nil, err
	}

	// 报告正文与四格统计分属两层：正文没有写入方时四格仍然成立，因此先组装统计，
	// 再把可选的正文行补进来（保持既有 {report, dimensions} 结构）。
	data := map[string]any{
		"student": map[string]any{"id": target.ID, "name": target.Name, "avatar": target.Avatar},
		"period":  period.toMap(),
		"attendance": map[string]any{
			"present_days": stats.PresentDays,
			"leave_days":   stats.LeaveDays,
			"total_days":   stats.TotalDays,
			"rate":         attendanceRate(stats.PresentDays, stats.TotalDays),
		},
		"points_earned":       stats.PointsEarned,
		"tasks_completed":     stats.TasksCompleted,
		"tasks_total":         stats.TasksTotal,
		"growth_record_count": stats.GrowthRecordCount,
	}

	// 正文必须落在请求周期内：只按 report_type 取最新会让「上周」请求拿到另一周期的正文，
	// 与四格统计错配。周期内有多条时仍取最新一条。
	var report domain.GrowthReport
	err = s.db.WithContext(ctx).Model(&domain.GrowthReport{}).
		Preload("Student").
		Where("student_id = ? AND kindergarten_id = ? AND status = ? AND report_type = ?",
			target.ID, pc.KindergartenID, 1, period.Type).
		Where("period_start >= ? AND period_start < ?", period.Start, period.EndExcl).
		Order("created_at DESC").
		First(&report).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		data["dimensions"] = []domain.GrowthReportDimension{}
		return data, nil
	}
	if err != nil {
		return nil, err
	}
	var dims []domain.GrowthReportDimension
	if err := s.db.WithContext(ctx).Where("report_id = ?", report.ID).Find(&dims).Error; err != nil {
		return nil, err
	}
	data["report"] = report
	data["dimensions"] = dims
	return data, nil
}

// ==================== Tasks ====================

func (s *ParentPortalService) taskReadNow() time.Time {
	clock := s.taskClock
	if clock == nil {
		clock = time.Now
	}
	return clock().In(shanghaiLoc())
}

// establishTaskReadSnapshot 用作用域内的一次一致性读固定 RR 读视图。
// 列表必须先知道 today 才能构造过滤条件，因此不能把 now 移到首个业务查询之后。
func establishTaskReadSnapshot(ctx context.Context, tx *gorm.DB, pc *ParentPortalContext) error {
	var anchor []uint64
	return taskScopeQuery(tx.Model(&domain.ParentTask{}), pc).
		Limit(1).Pluck("parent_tasks.id", &anchor).Error
}

// taskScopeWhere 是家长端任务可见性的唯一实现点：班级任务按当前孩子所在班级，
// 个体任务只按目标孩子。拆成纯函数便于钉住条件形状（执行结果由集成验证承担）。
func taskScopeWhere(pc *ParentPortalContext) (string, []any) {
	return "kindergarten_id = ? AND ((target_student_id = 0 AND class_id = ?) OR target_student_id = ?)",
		[]any{pc.KindergartenID, pc.CurrentStudent.ClassID, pc.CurrentStudent.ID}
}

func taskScopeQuery(db *gorm.DB, pc *ParentPortalContext) *gorm.DB {
	where, args := taskScopeWhere(pc)
	return db.Where(where, args...)
}

func taskIsActive(t *domain.ParentTask, now time.Time) bool {
	if t == nil || t.Status != 1 {
		return false
	}
	loc := shanghaiLoc()
	today := taskDayOf(now.In(loc))
	return !today.Before(taskDayOf(t.StartDate.In(loc))) && !taskEffectiveEnded(t, now)
}

// taskCheckinDateAt 用「取得写锁后的业务时间」决定首次提交是否有效及写入日期。
// 调用方必须在任务行与频率状态行加锁后重新取 now，避免锁等待跨午夜后沿用旧周期。
func taskCheckinDateAt(t *domain.ParentTask, now time.Time) (time.Time, error) {
	if !taskIsActive(t, now) {
		return time.Time{}, ErrParentInvalidParams
	}
	today := taskDayOf(now.In(shanghaiLoc()))
	if t.Frequency == domain.TaskFrequencyDaily || t.Frequency == domain.TaskFrequencyWeekly {
		_, checkinDate := taskPeriodRange(t, now)
		return checkinDate, nil
	}
	return today, nil
}

// taskPeriodCheckin 返回该孩子在当前周期内的提交（不存在时 found=false）。
//
// daily/weekly 按统一周期区间过滤；once 不按日期过滤，每任务每孩子最多一条，
// 由 TaskCheckInState 保证。这样截止后补交的 once 不会因 date=today 落在原 start..end 之外而误报未提交。
// found 已排除撤回行；列表/详情再与最近提交一起放在同一 RR 快照中读取。
func taskPeriodCheckin(
	ctx context.Context, db *gorm.DB, t *domain.ParentTask, studentID uint64, now time.Time,
) (domain.TaskCheckIn, bool, error) {
	q := db.WithContext(ctx).Model(&domain.TaskCheckIn{}).Where("task_id = ? AND student_id = ?", t.ID, studentID)
	if t.Frequency == domain.TaskFrequencyDaily || t.Frequency == domain.TaskFrequencyWeekly {
		periodStart, periodEnd := taskPeriodRange(t, now)
		q = q.Where("date >= ? AND date <= ?",
			periodStart.In(shanghaiLoc()).Format("2006-01-02"), periodEnd.In(shanghaiLoc()).Format("2006-01-02"))
	}
	var c domain.TaskCheckIn
	// 查询失败必须上报：静默当成「本周期未提交」会让家长看到可点的提交入口，
	// 点下去拿到 422，而实际只是查询失败——把故障伪装成了业务规则。
	err := q.Order("date DESC, id DESC").First(&c).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return c, false, nil
	}
	if err != nil {
		return c, false, err
	}
	// 撤回保留提交行用于历史，但读侧按“当前周期未提交”处理。
	return c, c.WithdrawnAt == nil, nil
}

type taskCheckinReadSnapshot struct {
	period    domain.TaskCheckIn
	submitted bool
	latest    *domain.TaskCheckIn
	count     int64
}

// readTaskCheckinSnapshotInTx 把周期提交与最近提交放在调用方的 RR 事务中。
// 事务边界由调用方控制，便于把未读、回应与历史等依赖当前提交状态的字段
// 纳入同一读快照，避免撤回/修改跨查询造成矛盾状态。
func readTaskCheckinSnapshotInTx(
	ctx context.Context, tx *gorm.DB, t *domain.ParentTask, studentID uint64, now time.Time,
) (taskCheckinReadSnapshot, error) {
	var snapshot taskCheckinReadSnapshot
	period, found, err := taskPeriodCheckin(ctx, tx, t, studentID, now)
	if err != nil {
		return snapshot, err
	}
	latest, err := latestTaskCheckin(ctx, tx, t.ID, studentID)
	if err != nil {
		return snapshot, err
	}
	snapshot.period = period
	snapshot.submitted = found && period.WithdrawnAt == nil
	snapshot.latest = latest
	return snapshot, nil
}

// readTaskCheckinSnapshotsInTx 用一次查询加载整页孩子的提交，再在内存里派生
// 周期提交、最近提交与历史条数。列表不能逐任务调用单条 helper，否则 50 条任务
// 仅提交快照就会产生约 150 次 SQL。
func readTaskCheckinSnapshotsInTx(
	ctx context.Context, tx *gorm.DB, tasks []domain.ParentTask, studentID uint64, now time.Time,
) (map[uint64]taskCheckinReadSnapshot, error) {
	out := make(map[uint64]taskCheckinReadSnapshot, len(tasks))
	if len(tasks) == 0 {
		return out, nil
	}
	taskIDs := make([]uint64, 0, len(tasks))
	byID := make(map[uint64]domain.ParentTask, len(tasks))
	for _, task := range tasks {
		taskIDs = append(taskIDs, task.ID)
		byID[task.ID] = task
		out[task.ID] = taskCheckinReadSnapshot{}
	}
	var checkins []domain.TaskCheckIn
	if err := tx.WithContext(ctx).Model(&domain.TaskCheckIn{}).
		Select("id", "task_id", "date", "created_at", "updated_at", "version", "response_id", "withdrawn_at").
		Where("task_id IN ? AND student_id = ?", taskIDs, studentID).
		Order("date DESC, id DESC, task_id ASC, created_at DESC").
		Find(&checkins).Error; err != nil {
		return nil, err
	}
	for i := range checkins {
		checkin := &checkins[i]
		snapshot := out[checkin.TaskID]
		snapshot.count++
		if snapshot.latest == nil || checkin.CreatedAt.After(snapshot.latest.CreatedAt) ||
			(checkin.CreatedAt.Equal(snapshot.latest.CreatedAt) && checkin.ID > snapshot.latest.ID) {
			latest := *checkin
			snapshot.latest = &latest
		}
		task := byID[checkin.TaskID]
		inPeriod := task.Frequency != domain.TaskFrequencyDaily && task.Frequency != domain.TaskFrequencyWeekly
		if !inPeriod {
			start, end := taskPeriodRange(&task, now)
			date := taskDayOf(checkin.Date.In(shanghaiLoc()))
			inPeriod = !date.Before(start) && !date.After(end)
		}
		if inPeriod && (snapshot.period.ID == 0 || checkin.Date.After(snapshot.period.Date) ||
			(checkin.Date.Equal(snapshot.period.Date) && checkin.ID > snapshot.period.ID)) {
			snapshot.period = *checkin
		}
		out[checkin.TaskID] = snapshot
	}
	for taskID, snapshot := range out {
		snapshot.submitted = snapshot.period.ID != 0 && snapshot.period.WithdrawnAt == nil
		out[taskID] = snapshot
	}
	return out, nil
}

func taskCreatorView(task *domain.ParentTask) map[string]any {
	view := map[string]any{"id": task.CreatorID, "nickname": "", "avatar": ""}
	if task.Creator != nil {
		view["nickname"] = task.Creator.Nickname
		view["avatar"] = task.Creator.Avatar
	}
	return view
}

func taskCurrentCheckinSummary(checkin *domain.TaskCheckIn) map[string]any {
	if checkin == nil {
		return nil
	}
	var withdrawnAt any
	if checkin.WithdrawnAt != nil {
		withdrawnAt = checkin.WithdrawnAt.UTC().Format(time.RFC3339)
	}
	return map[string]any{
		"id":           checkin.ID,
		"date":         checkin.Date.Format("2006-01-02"),
		"created_at":   checkin.CreatedAt.UTC().Format(time.RFC3339),
		"updated_at":   checkin.UpdatedAt.UTC().Format(time.RFC3339),
		"version":      checkin.Version,
		"response_id":  checkin.ResponseID,
		"withdrawn":    checkin.WithdrawnAt != nil,
		"withdrawn_at": withdrawnAt,
	}
}

func taskCanWriteCheckin(task *domain.ParentTask, checkin *domain.TaskCheckIn, now time.Time) (bool, bool) {
	if !isC5RecordTask(task) || checkin == nil || checkin.WithdrawnAt != nil || !taskIsActive(task, now) {
		return false, false
	}
	return true, true
}

func latestTaskCheckin(ctx context.Context, db *gorm.DB, taskID, studentID uint64) (*domain.TaskCheckIn, error) {
	var checkin domain.TaskCheckIn
	err := db.WithContext(ctx).
		Where("task_id = ? AND student_id = ?", taskID, studentID).
		Order("created_at DESC, id DESC").First(&checkin).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &checkin, nil
}

// ParentTaskListFilter 家长端任务列表过滤条件。
// Scope: active（默认，进行中）/ checked（本孩子已打卡）/ all（全部，含已结束）。
// RecordOnly 在 SQL 分页前过滤记录型任务，避免前端丢 legacy 后旧记录任务不可达。
type ParentTaskListFilter struct {
	Scope      string
	RecordOnly bool
}

// normalizeParentTaskScope 归一化任务分段。契约只有 active/checked/all，
// 拼错按 active 处理——与通知 is_read 同策略，参数失误不该让整页 400。
func normalizeParentTaskScope(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "checked":
		return "checked"
	case "all":
		return "all"
	default:
		return "active"
	}
}

// taskDisplayStatus 列表/详情展示用状态：老师手动结束（status=0）或已过 end_date
// 都是 0。未开始的任务仍是 1，前端用 start_date 自己区分「未开始」。
func taskDisplayStatus(t *domain.ParentTask, now time.Time) int8 {
	if taskEffectiveEnded(t, now) {
		return 0
	}
	return 1
}

// taskResponseTeacherNicknames 批量取回应老师昵称，一次 IN 查询。
// 老师账号已删除时不出现该 id，调用方按空昵称回退「老师的回应」。
func (s *ParentPortalService) taskResponseTeacherNicknames(ctx context.Context, db *gorm.DB, ids []uint64) (map[uint64]string, error) {
	out := make(map[uint64]string, len(ids))
	uniq := make([]uint64, 0, len(ids))
	seen := make(map[uint64]struct{}, len(ids))
	for _, id := range ids {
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
		return out, nil
	}
	var users []domain.User
	if err := db.WithContext(ctx).Select("id", "nickname").Where("id IN ?", uniq).Find(&users).Error; err != nil {
		return nil, err
	}
	for _, u := range users {
		out[u.ID] = u.Nickname
	}
	return out, nil
}

func (s *ParentPortalService) ListTasks(ctx context.Context, pc *ParentPortalContext, page, pageSize int) (map[string]any, error) {
	return s.ListTasksFiltered(ctx, pc, ParentTaskListFilter{}, page, pageSize)
}

// ListTasksFiltered 按 scope 读取当前孩子的任务列表：
//   - active：进行中（status=1 且 start<=今天<=end），创建时间倒序（既有行为）；
//   - checked：当前孩子已打卡过的任务（不限日期/状态），最近打卡时间倒序；
//   - all：该班全部任务（含已结束与未开始），end_date 倒序，再按 id 倒序。
//
// 三种分段共用 taskScopeQuery 的班级/个体/园所/软删收敛，分段只决定日期与排序。
func (s *ParentPortalService) ListTasksFiltered(
	ctx context.Context, pc *ParentPortalContext, filter ParentTaskListFilter, page, pageSize int,
) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}
	tx := s.db.WithContext(ctx).Begin(&sql.TxOptions{Isolation: sql.LevelRepeatableRead})
	if tx.Error != nil {
		return nil, tx.Error
	}
	defer func() { _ = tx.Rollback() }()
	// 先建立 RR 读视图，再采样业务时间；否则跨午夜时旧日期可能过滤掉新快照中的提交。
	if err := establishTaskReadSnapshot(ctx, tx, pc); err != nil {
		return nil, err
	}
	now := s.taskReadNow()
	today := now.Format("2006-01-02")
	scope := normalizeParentTaskScope(filter.Scope)
	q := taskScopeQuery(tx.Model(&domain.ParentTask{}), pc)
	switch scope {
	case "all":
		// 全部：不加日期/状态过滤，已结束与未开始都返回。
	case "checked":
		// EXISTS 保证一任务一行：同一任务每日可多次提交，join 会把任务重复列出。
		q = q.Where(
			"EXISTS (SELECT 1 FROM task_check_ins AS ck WHERE ck.task_id = parent_tasks.id AND ck.student_id = ? AND ck.deleted_at IS NULL)",
			pc.CurrentStudent.ID,
		)
	default:
		q = q.Where("status = 1 AND start_date <= ? AND (allow_late_submission = ? OR end_date >= ?)", today, true, today)
	}
	if filter.RecordOnly {
		q = q.Where(c5RecordTaskPredicateSQL)
	}
	var total int64
	if err := q.Session(&gorm.Session{}).Count(&total).Error; err != nil {
		return nil, err
	}
	offset := (page - 1) * pageSize
	rowsQ := q.Session(&gorm.Session{})
	switch scope {
	case "all":
		rowsQ = rowsQ.Order("end_date DESC, parent_tasks.id DESC")
	case "checked":
		rowsQ = rowsQ.Order(clause.OrderBy{Expression: clause.Expr{
			SQL:  "(SELECT MAX(ck.created_at) FROM task_check_ins AS ck WHERE ck.task_id = parent_tasks.id AND ck.student_id = ? AND ck.deleted_at IS NULL) DESC, parent_tasks.id DESC",
			Vars: []interface{}{pc.CurrentStudent.ID},
		}})
	default:
		rowsQ = rowsQ.Order("created_at DESC")
	}
	var rows []domain.ParentTask
	if err := preloadSharedUsers(ctx, rowsQ, "Creator").Offset(offset).Limit(pageSize).Find(&rows).Error; err != nil {
		return nil, err
	}
	if _, dedicated := sessionFrom(ctx); dedicated {
		ids := make([]uint64, 0, len(rows))
		for _, r := range rows {
			ids = append(ids, r.CreatorID)
		}
		displays, err := familyTeachers(ctx, tx, pc, ids)
		if err != nil {
			return nil, err
		}
		for i := range rows {
			task := &rows[i]
			if task.ClassID == pc.CurrentStudent.ClassID {
				task.Creator = familyDisplayUser(task.CreatorID, displays[task.CreatorID])
			}
		}
	}
	list := make([]map[string]any, 0, len(rows))
	taskIDs := make([]uint64, 0, len(rows))
	for _, r := range rows {
		taskIDs = append(taskIDs, r.ID)
	}
	snapshots, err := readTaskCheckinSnapshotsInTx(ctx, tx, rows, pc.CurrentStudent.ID, now)
	if err != nil {
		log.L(ctx).Error("parent list tasks checkin snapshots failed", "err", err)
		return nil, err
	}
	// 未读只认当前周期仍未撤回的提交；旧周期回应仅保留在版本历史中。
	currentCheckinIDs := make(map[uint64]uint64, len(rows))
	versions := make([][]any, 0, len(rows))
	for taskID, snapshot := range snapshots {
		if snapshot.period.ID != 0 {
			versions = append(versions, []any{taskID, snapshot.period.ID, snapshot.period.Version})
		}
		if snapshot.submitted {
			currentCheckinIDs[taskID] = snapshot.period.ID
		}
	}
	events, err := repository.TaskPeriodEvents(ctx, tx, pc.KindergartenID, pc.CurrentStudent.ID, versions)
	if err != nil {
		return nil, err
	}
	unread, err := s.unreadSupplementTaskIDs(ctx, tx, pc, taskIDs, currentCheckinIDs)
	if err != nil {
		log.L(ctx).Error("parent list tasks count failed", "scope", "unread_supplement", "err", err)
		return nil, err
	}
	unreadResponse, err := s.unreadResponseTaskIDs(ctx, tx, pc, taskIDs, currentCheckinIDs)
	if err != nil {
		log.L(ctx).Error("parent list tasks count failed", "scope", "unread_response", "err", err)
		return nil, err
	}
	for _, r := range rows {
		snapshot := snapshots[r.ID]
		submitted := snapshot.submitted
		// 「已回应」= 本周期提交已被主回应关闭；补充回应不改变 response_id，不影响这一态。
		responded := submitted && snapshot.period.ResponseID > 0
		latest := snapshot.latest
		canModify, canWithdraw := taskCanWriteCheckin(&r, latest, now)
		list = append(list, map[string]any{
			"id": r.ID, "title": r.Title, "description": r.Description, "intro": r.Intro,
			"learning_link": r.LearningLink, "frequency": r.Frequency, "target_student_id": r.TargetStudentID,
			"creator":      taskCreatorView(&r),
			"allow_public": r.AllowPublic, "allow_late_submission": r.AllowLateSubmission,
			"recognition_ritual": r.RecognitionRitual,
			"star_scope":         r.StarScope, "star_goal": r.StarGoal,
			"start_date": r.StartDate.Format("2006-01-02"), "end_date": r.EndDate.Format("2006-01-02"),
			"status": taskDisplayStatus(&r, now), "checked_in_today": submitted, "submitted_current_period": submitted,
			"current_period_event": events[r.ID],
			"responded":            responded,
			"can_modify":           canModify, "can_withdraw": canWithdraw,
			"checkin_count": snapshot.count, "current_checkin": taskCurrentCheckinSummary(latest),
			"has_unread_response": unreadResponse[r.ID], "has_unread_supplement": unread[r.ID],
			"created_at": r.CreatedAt.UTC().Format(time.RFC3339),
		})
	}
	if err := tx.Commit().Error; err != nil {
		return nil, err
	}
	return map[string]any{"list": list, "total": total, "page": page, "page_size": pageSize, "business_date": today}, nil
}

func (s *ParentPortalService) GetTask(ctx context.Context, pc *ParentPortalContext, id uint64) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}
	tx := s.db.WithContext(ctx).Begin(&sql.TxOptions{Isolation: sql.LevelRepeatableRead})
	if tx.Error != nil {
		return nil, tx.Error
	}
	defer func() { _ = tx.Rollback() }()
	// 任务行查询就是首个一致性读；读视图建立后再采样业务时间，避免跨午夜混用日期。
	var t domain.ParentTask
	if err := preloadSharedUsers(ctx, taskScopeQuery(tx, pc), "Creator").Where("id = ?", id).First(&t).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrParentNotFound
		}
		return nil, err
	}
	now := s.taskReadNow()
	// 已结束/未开始的任务同样要能打开详情：家长在「全部」里回看老师和自己的记录。
	// 可见范围（班级/个体孩子/园所/软删）已由 taskScopeQuery 收敛，不再按日期拒绝。
	snapshot, err := readTaskCheckinSnapshotInTx(ctx, tx, &t, pc.CurrentStudent.ID, now)
	if err != nil {
		log.L(ctx).Error("parent get task checkin snapshot failed", "task", id, "err", err)
		return nil, err
	}
	submitted := snapshot.submitted
	responded := submitted && snapshot.period.ResponseID > 0

	// 最近一条提交（「我的提交」卡）与周期提交来自同一快照，避免撤回跨查询造成矛盾状态。
	latest := snapshot.latest
	var cur domain.TaskCheckIn
	hasCurrent := latest != nil
	var currentCheckin any
	historySummary := []TaskCheckInHistoryItem{}
	var historyTotal int64
	if hasCurrent {
		cur = *latest
		current := taskCurrentCheckinSummary(&cur)
		current["content"] = cur.Content
		current["media_file_id"] = cur.MediaFileID
		current["media_url"] = cur.MediaURL
		current["public_status"] = publicCheckinStatus(&cur)
		current["public_visible"] = publicCheckinVisible(&t, &cur, pc.CurrentStudent.ClassID, now)
		currentCheckin = current
		revisions, total, err := repository.NewTaskRepo(tx).ListLatestCheckInRevisions(ctx, repository.TaskCheckInRevisionFilter{
			KindergartenID: pc.KindergartenID,
			TaskID:         t.ID,
			CheckInID:      cur.ID,
			StudentID:      pc.CurrentStudent.ID,
		}, 3)
		if err != nil {
			log.L(ctx).Error("parent get task history summary failed", "task", id, "err", err)
			return nil, err
		}
		historyTotal = total
		historySummary = taskCheckInHistoryPage(revisions, total, pagination.Query{Page: 1, PageSize: 3}, func(actorID uint64) string {
			if actorID == pc.UserID {
				return "我"
			}
			return "另一位家长"
		}).Items
	}
	canModify, canWithdraw := taskCanWriteCheckin(&t, latest, now)

	var responses []domain.TaskResponse
	// 详情只返回当前周期提交的当前主回应。旧周期回应可能创建得更晚，但不能
	// 仅凭 created_at 或 id 混进当前回应；它们只从 revision 历史读取。
	if submitted && snapshot.period.ResponseID > 0 {
		// 一条 period 回应会覆盖同一孩子的多条提交，裸 join 会让同一条主回应重复出现 N 次。
		if err := tx.WithContext(ctx).Table("task_responses AS r").
			Joins("INNER JOIN task_check_ins AS c ON c.response_id = r.id AND c.deleted_at IS NULL").
			Where("r.deleted_at IS NULL AND r.id = ? AND c.id = ? AND c.task_id = ? AND c.student_id = ? AND c.withdrawn_at IS NULL",
				snapshot.period.ResponseID, snapshot.period.ID, id, pc.CurrentStudent.ID).
			Group("r.id").
			Order("r.created_at ASC").Find(&responses).Error; err != nil {
			log.L(ctx).Error("parent get task responses failed", "task", id, "err", err)
			return nil, err
		}
	}
	mainIDs := make([]uint64, 0, len(responses))
	for _, r := range responses {
		mainIDs = append(mainIDs, r.ID)
	}
	var supplements map[uint64][]taskSupplementRow
	if submitted && snapshot.period.ID > 0 {
		supplements, err = s.taskSupplementsForStudent(ctx, tx, id, pc.CurrentStudent.ID, snapshot.period.ID)
	} else {
		supplements = map[uint64][]taskSupplementRow{}
	}
	if err != nil {
		log.L(ctx).Error("parent get task supplements failed", "task", id, "err", err)
		return nil, err
	}
	// 反馈按家长账号一条一条存：先把主回应与补充回应用到的 id 合并，一次查出 my_reaction，
	// 避免每条回应单独查一次。
	allIDs := append([]uint64{}, mainIDs...)
	for _, items := range supplements {
		for _, sp := range items {
			allIDs = append(allIDs, sp.ResponseID)
		}
	}
	reactions := map[uint64]string{}
	if len(allIDs) > 0 {
		var rows []domain.TaskResponseReaction
		if err := tx.WithContext(ctx).
			Where("response_id IN ? AND user_id = ?", allIDs, pc.UserID).
			Find(&rows).Error; err != nil {
			log.L(ctx).Error("parent get task reactions failed", "task", id, "err", err)
			return nil, err
		}
		for _, r := range rows {
			reactions[r.ResponseID] = r.Reaction
		}
	}
	// 老师昵称与回应一起批量取：一页详情里的主回应 + 补充回应一次 IN 查询。
	teacherIDs := make([]uint64, 0, len(responses))
	for _, r := range responses {
		teacherIDs = append(teacherIDs, r.TeacherID)
	}
	for _, items := range supplements {
		for _, sp := range items {
			teacherIDs = append(teacherIDs, sp.TeacherID)
		}
	}
	var teachers map[uint64]string
	if _, dedicated := sessionFrom(ctx); dedicated {
		if t.ClassID == pc.CurrentStudent.ClassID {
			displays, err := familyTeachers(ctx, tx, pc, append(teacherIDs, t.CreatorID))
			if err != nil {
				return nil, err
			}
			t.Creator = familyDisplayUser(t.CreatorID, displays[t.CreatorID])
			teachers = make(map[uint64]string, len(displays))
			for uid, display := range displays {
				teachers[uid] = display.Name
			}
		}
	} else {
		teachers, err = s.taskResponseTeacherNicknames(ctx, tx, teacherIDs)
	}
	if err != nil {
		log.L(ctx).Error("parent get task teachers failed", "task", id, "err", err)
		return nil, err
	}
	respOut := make([]map[string]any, 0, len(responses))
	for _, r := range responses {
		spOut := make([]map[string]any, 0, len(supplements[r.ID]))
		for _, sp := range supplements[r.ID] {
			spOut = append(spOut, map[string]any{
				"id": sp.ResponseID, "checkin_id": sp.CheckInID, "ritual": sp.Ritual,
				"sticker_key": sp.StickerKey, "content": sp.Content, "media_url": sp.MediaURL,
				"teacher":     map[string]any{"nickname": teachers[sp.TeacherID]},
				"created_at":  sp.CreatedAt.UTC().Format(time.RFC3339),
				"my_reaction": reactions[sp.ResponseID],
			})
		}
		respOut = append(respOut, map[string]any{
			"id": r.ID, "ritual": r.Ritual, "sticker_key": r.StickerKey, "content": r.Content,
			"media_url": r.MediaURL, "response_type": r.ResponseType,
			"teacher":     map[string]any{"nickname": teachers[r.TeacherID]},
			"created_at":  r.CreatedAt.UTC().Format(time.RFC3339),
			"my_reaction": reactions[r.ID],
			"supplements": spOut,
		})
	}
	var reqs []string
	_ = json.Unmarshal([]byte(t.Requirements), &reqs)
	if reqs == nil {
		reqs = []string{}
	}
	var readMark domain.TaskReadMark
	if err := tx.WithContext(ctx).
		Where("task_id = ? AND user_id = ? AND student_id = ?", t.ID, pc.UserID, pc.CurrentStudent.ID).
		First(&readMark).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		log.L(ctx).Error("parent get task read mark failed", "task", id, "err", err)
		return nil, err
	}
	isUnread := func(createdAt time.Time) bool {
		return readMark.LastReadAt == nil || !createdAt.Before(*readMark.LastReadAt)
	}
	hasUnreadResponse := false
	for _, r := range responses {
		if isUnread(r.CreatedAt) {
			hasUnreadResponse = true
			break
		}
	}
	hasUnreadSupplement := false
	for _, items := range supplements {
		for _, sp := range items {
			if isUnread(sp.CreatedAt) {
				hasUnreadSupplement = true
				break
			}
		}
		if hasUnreadSupplement {
			break
		}
	}
	if err := tx.Commit().Error; err != nil {
		return nil, err
	}
	return map[string]any{
		"id": t.ID, "title": t.Title, "description": t.Description, "intro": t.Intro,
		"requirements": reqs, "learning_link": t.LearningLink, "frequency": t.Frequency,
		"target_student_id": t.TargetStudentID, "allow_public": t.AllowPublic,
		"creator":               taskCreatorView(&t),
		"allow_late_submission": t.AllowLateSubmission,
		"recognition_ritual":    t.RecognitionRitual, "star_scope": t.StarScope, "star_goal": t.StarGoal,
		"start_date": t.StartDate.Format("2006-01-02"), "end_date": t.EndDate.Format("2006-01-02"),
		"status": taskDisplayStatus(&t, now), "checked_in_today": submitted, "submitted_current_period": submitted,
		"responded": responded, "can_modify": canModify, "can_withdraw": canWithdraw,
		"has_unread_response": hasUnreadResponse, "has_unread_supplement": hasUnreadSupplement,
		"current_checkin": currentCheckin,
		"history_summary": historySummary, "history_total": historyTotal,
		"responses": respOut, "created_at": t.CreatedAt.UTC().Format(time.RFC3339),
		"business_date": now.Format("2006-01-02"),
	}, nil
}

// MarkTaskRead 清除当前孩子在该任务下的主回应与补充回应未读标记（upsert）。
//
// 用 ON DUPLICATE 而不是「先查再写」：并发打开详情（连点、多端）不应 500，
// 查询与写入之间的窗口也不能产生第二行（唯一索引会直接拒绝）。
func (s *ParentPortalService) MarkTaskRead(ctx context.Context, pc *ParentPortalContext, taskID uint64) (map[string]any, error) {
	return s.markTaskReadAt(ctx, pc, taskID, time.Now().In(shanghaiLoc()))
}

func (s *ParentPortalService) markTaskReadAt(ctx context.Context, pc *ParentPortalContext, taskID uint64, readAt time.Time) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}
	var t domain.ParentTask
	if err := taskScopeQuery(s.db.WithContext(ctx), pc).Where("id = ?", taskID).First(&t).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrParentNotFound
		}
		return nil, err
	}
	// 已结束/未开始任务仍可回看并清除未读；可见性已由 taskScopeQuery 收敛。
	// 截断到毫秒，避免 MySQL 将不足毫秒的值四舍五入到下一秒后误判同毫秒回应已读。
	now := readAt.Truncate(time.Millisecond)
	mark := domain.TaskReadMark{
		KindergartenID: pc.KindergartenID,
		TaskID:         taskID,
		UserID:         pc.UserID,
		StudentID:      pc.CurrentStudent.ID,
		LastReadAt:     &now,
	}
	if err := s.db.WithContext(ctx).Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "task_id"}, {Name: "user_id"}, {Name: "student_id"}},
		DoUpdates: clause.Assignments(map[string]any{
			// 请求可能乱序提交：旧请求恢复后不得把已推进的读时间覆盖回去。
			"last_read_at": gorm.Expr("GREATEST(COALESCE(task_read_marks.last_read_at, ?), ?)", now, now),
			// 唯一索引把软删行也算在内：命中旧行时必须复活，否则读标记永远写不进去。
			"deleted_at": nil,
		}),
	}).Create(&mark).Error; err != nil {
		return nil, err
	}
	var stored domain.TaskReadMark
	if err := s.db.WithContext(ctx).
		Where("task_id = ? AND user_id = ? AND student_id = ?", taskID, pc.UserID, pc.CurrentStudent.ID).
		First(&stored).Error; err != nil {
		return nil, err
	}
	if stored.LastReadAt == nil {
		return nil, fmt.Errorf("task read mark for task %d has no last_read_at", taskID)
	}
	return map[string]any{"last_read_at": stored.LastReadAt.UTC().Format(time.RFC3339)}, nil
}

// unreadResponseTaskIDs 返回当前孩子有未读主回应的任务 id 集合。
// 只认当前周期未撤回提交的 response_id；旧周期回应仅保留在 revision 历史中。
func (s *ParentPortalService) unreadResponseTaskIDs(
	ctx context.Context,
	db *gorm.DB,
	pc *ParentPortalContext,
	taskIDs []uint64,
	currentCheckinIDs map[uint64]uint64,
) (map[uint64]bool, error) {
	out := make(map[uint64]bool, len(taskIDs))
	checkinIDs := taskCurrentCheckinIDs(currentCheckinIDs)
	if len(taskIDs) == 0 || len(checkinIDs) == 0 || pc.CurrentStudent == nil {
		return out, nil
	}
	var ids []uint64
	err := db.WithContext(ctx).
		Table("task_check_ins AS c").
		Joins("INNER JOIN task_responses AS r ON r.id = c.response_id AND r.deleted_at IS NULL").
		Joins("LEFT JOIN task_read_marks AS m ON m.task_id = c.task_id AND m.user_id = ? AND m.student_id = c.student_id AND m.deleted_at IS NULL", pc.UserID).
		Where("c.task_id IN ? AND c.id IN ? AND c.student_id = ? AND c.response_id <> 0 AND c.withdrawn_at IS NULL", taskIDs, checkinIDs, pc.CurrentStudent.ID).
		Where("(m.last_read_at IS NULL OR r.created_at >= m.last_read_at)").
		Group("c.task_id").
		Pluck("c.task_id", &ids).Error
	if err != nil {
		return nil, err
	}
	for _, id := range ids {
		out[id] = true
	}
	return out, nil
}

// taskCurrentCheckinIDs 把任务→当前周期提交映射去重成 IN 查询参数。
func taskCurrentCheckinIDs(current map[uint64]uint64) []uint64 {
	ids := make([]uint64, 0, len(current))
	for _, checkinID := range current {
		if checkinID > 0 {
			ids = append(ids, checkinID)
		}
	}
	return ids
}

// unreadSupplementTaskIDs 返回当前孩子有未读补充回应的任务 id 集合。
// 与主回应一致：只统计当前周期未撤回提交上的当前补充，旧周期不产生红点。
func (s *ParentPortalService) unreadSupplementTaskIDs(
	ctx context.Context,
	db *gorm.DB,
	pc *ParentPortalContext,
	taskIDs []uint64,
	currentCheckinIDs map[uint64]uint64,
) (map[uint64]bool, error) {
	out := make(map[uint64]bool, len(taskIDs))
	checkinIDs := taskCurrentCheckinIDs(currentCheckinIDs)
	if len(taskIDs) == 0 || len(checkinIDs) == 0 || pc.CurrentStudent == nil {
		return out, nil
	}
	var ids []uint64
	// 手写 Table 不走软删：补充关系、提交、回应、读标记四处都要自己补 deleted_at。
	err := db.WithContext(ctx).
		Table("task_response_supplements AS s").
		Joins("INNER JOIN task_check_ins AS c ON c.id = s.check_in_id AND c.deleted_at IS NULL").
		Joins("INNER JOIN task_responses AS r ON r.id = s.response_id AND r.deleted_at IS NULL").
		Joins("LEFT JOIN task_read_marks AS m ON m.task_id = c.task_id AND m.user_id = ? AND m.student_id = c.student_id AND m.deleted_at IS NULL", pc.UserID).
		Where("s.deleted_at IS NULL AND c.task_id IN ? AND c.id IN ? AND c.student_id = ?", taskIDs, checkinIDs, pc.CurrentStudent.ID).
		Where("c.response_id <> 0 AND c.withdrawn_at IS NULL AND r.id > c.response_id").
		Where("(m.last_read_at IS NULL OR r.created_at >= m.last_read_at)").
		Group("c.task_id").
		Pluck("c.task_id", &ids).Error
	if err != nil {
		return nil, err
	}
	for _, id := range ids {
		out[id] = true
	}
	return out, nil
}

// taskSupplementRow 某条主回应下的补充回应（含补充回应自身的展示字段）。
// MainID 是这条补充所附着的**主**回应 id：补充关系里存的 response_id 是补充自己的，
// 主回应要经 checkin.response_id 反查。
type taskSupplementRow struct {
	ResponseID uint64    `gorm:"column:response_id"`
	CheckInID  uint64    `gorm:"column:check_in_id"`
	MainID     uint64    `gorm:"column:main_id"`
	TeacherID  uint64    `gorm:"column:teacher_id"`
	Ritual     string    `gorm:"column:ritual"`
	StickerKey string    `gorm:"column:sticker_key"`
	Content    string    `gorm:"column:content"`
	MediaURL   string    `gorm:"column:media_url"`
	CreatedAt  time.Time `gorm:"column:created_at"`
}

// taskSupplementsForStudent 取当前孩子指定提交上的补充回应，按主回应 id 分组。
// checkinID 必须是当前周期仍未撤回的提交，旧周期补充只从 revision 历史读取。
func (s *ParentPortalService) taskSupplementsForStudent(ctx context.Context, db *gorm.DB, taskID, studentID, checkinID uint64) (map[uint64][]taskSupplementRow, error) {
	var rows []taskSupplementRow
	if err := db.WithContext(ctx).Table("task_response_supplements AS s").
		Select("s.response_id, s.check_in_id, c.response_id AS main_id, r.teacher_id, r.ritual, r.sticker_key, r.content, r.media_url, r.created_at").
		Joins("INNER JOIN task_check_ins AS c ON c.id = s.check_in_id AND c.deleted_at IS NULL").
		Joins("INNER JOIN task_responses AS r ON r.id = s.response_id AND r.deleted_at IS NULL").
		Where("c.id = ? AND c.task_id = ? AND c.student_id = ? AND c.response_id <> 0 AND c.withdrawn_at IS NULL", checkinID, taskID, studentID).
		Where("s.deleted_at IS NULL AND r.id > c.response_id").
		Order("s.created_at ASC, s.id ASC").Scan(&rows).Error; err != nil {
		return nil, err
	}
	out := make(map[uint64][]taskSupplementRow, len(rows))
	for _, r := range rows {
		out[r.MainID] = append(out[r.MainID], r)
	}
	return out, nil
}

func (s *ParentPortalService) CheckinTask(ctx context.Context, pc *ParentPortalContext, taskID uint64, content string, mediaFileID uint64) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}
	var out map[string]any
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockParentMedia(ctx, tx, pc); err != nil {
			return err
		}
		var t domain.ParentTask
		// 先锁任务行：家长提交会写 task_check_in_states 与 task_check_ins，
		// 与 DeleteTask 的级联（先锁回应、再删 checkin/state）反序时会死锁。
		if err := taskScopeQuery(tx, pc).Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND status = 1", taskID).First(&t).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrParentNotFound
			}
			return err
		}
		state := domain.TaskCheckInState{TaskID: taskID, StudentID: pc.CurrentStudent.ID}
		if err := tx.Clauses(clause.OnConflict{DoNothing: true}).Create(&state).Error; err != nil {
			return err
		}
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("task_id = ? AND student_id = ?", taskID, pc.CurrentStudent.ID).First(&state).Error; err != nil {
			return err
		}
		// 业务时间必须取自行锁全部取得之后：等待锁可能跨午夜或任务截止日，
		// 用请求到达前的 now/today 会写入已经失效的周期。
		now := time.Now().In(shanghaiLoc())
		checkinDate, err := taskCheckinDateAt(&t, now)
		if err != nil {
			return err
		}
		if state.LastCheckInDate != nil {
			last := time.Date(state.LastCheckInDate.Year(), state.LastCheckInDate.Month(), state.LastCheckInDate.Day(), 0, 0, 0, 0, shanghaiLoc())
			periodStart, _ := taskPeriodRange(&t, now)
			switch t.Frequency {
			case domain.TaskFrequencyDaily, domain.TaskFrequencyWeekly:
				if !last.Before(periodStart) {
					return ErrParentInvalidParams
				}
			case domain.TaskFrequencyOnce:
				return ErrParentInvalidParams
			}
		}
		var mediaURL string
		if mediaFileID > 0 {
			var f domain.File
			if err := tx.Where("id = ? AND user_id = ? AND biz_type = ? AND deleted_at IS NULL", mediaFileID, pc.UserID, "task").First(&f).Error; err != nil {
				return ErrParentInvalidParams
			}
			if f.FileType != "image" && f.FileType != "audio" {
				return ErrParentInvalidParams
			}
			if !mediaFileAllowed(ctx, f, pc.KindergartenID, pc.UserID, "task", false) {
				return ErrParentInvalidParams
			}
			mediaURL = f.FileURL
		}
		checkin := &domain.TaskCheckIn{
			TaskID: taskID, StudentID: pc.CurrentStudent.ID, UserID: pc.UserID,
			Date: checkinDate, Content: content, MediaFileID: mediaFileID, MediaURL: mediaURL,
			Version: 1,
		}
		if err := tx.Create(checkin).Error; err != nil {
			return ErrParentInvalidParams
		}
		inserted, err := repository.AppendTaskCheckInRevision(ctx, tx, &domain.TaskCheckInRevision{
			KindergartenID:      pc.KindergartenID,
			TaskID:              taskID,
			CheckInID:           checkin.ID,
			StudentID:           pc.CurrentStudent.ID,
			Version:             1,
			Content:             checkin.Content,
			MediaFileID:         checkin.MediaFileID,
			MediaURL:            checkin.MediaURL,
			EventType:           domain.TaskCheckInRevisionSubmitted,
			ActorUserID:         pc.UserID,
			EventAt:             checkin.CreatedAt,
			SupplementsSnapshot: []domain.TaskResponseSnapshot{},
		})
		if err != nil {
			return err
		}
		if !inserted {
			return fmt.Errorf("append initial checkin revision: duplicate version %d", checkin.Version)
		}
		if err := tx.Model(&state).Update("last_check_in_date", checkinDate).Error; err != nil {
			return err
		}

		out = map[string]any{
			"id": checkin.ID, "message": "已提交，等待老师回应",
			"created_at": checkin.CreatedAt.UTC().Format(time.RFC3339),
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

func (s *ParentPortalService) CheckinHistory(ctx context.Context, pc *ParentPortalContext, taskID uint64, page, pageSize int) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}
	// 与列表/详情同口径：个体任务只对目标孩子可见，跨家庭直接访问应被拒绝，
	// 不能返回空列表（否则「直接访问也被拒绝」的规格无法成立）。
	var t domain.ParentTask
	if err := taskScopeQuery(s.db.WithContext(ctx), pc).Where("id = ?", taskID).First(&t).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, ErrParentNotFound
		}
		return nil, err
	}
	// 契约写了 page/page_size/total：先按总数分页，total 必须是全量条数而不是当前页长度，
	// 否则前端没法判断还有没有下一页。
	var total int64
	if err := s.db.WithContext(ctx).Model(&domain.TaskCheckIn{}).
		Where("task_id = ? AND student_id = ?", taskID, pc.CurrentStudent.ID).Count(&total).Error; err != nil {
		log.L(ctx).Error("parent checkin history count failed", "task", taskID, "err", err)
		return nil, err
	}
	var rows []domain.TaskCheckIn
	if err := s.db.WithContext(ctx).Preload("Student").
		Where("task_id = ? AND student_id = ?", taskID, pc.CurrentStudent.ID).
		Order("date DESC").Offset((page - 1) * pageSize).Limit(pageSize).
		Find(&rows).Error; err != nil {
		log.L(ctx).Error("parent checkin history list failed", "task", taskID, "err", err)
		return nil, err
	}
	list := make([]map[string]any, len(rows))
	now := time.Now().In(shanghaiLoc())
	for i, r := range rows {
		studentName := ""
		if r.Student != nil {
			studentName = r.Student.Name
		}
		var approvedAt, revokedAt any
		if r.PublicApprovedAt != nil {
			approvedAt = r.PublicApprovedAt.UTC().Format(time.RFC3339)
		}
		if r.PublicRevokedAt != nil {
			revokedAt = r.PublicRevokedAt.UTC().Format(time.RFC3339)
		}
		list[i] = map[string]any{
			"id": r.ID, "date": r.Date.Format("2006-01-02"), "content": r.Content,
			"media_url": r.MediaURL, "student_name": studentName, "response_id": r.ResponseID,
			"is_public_requested":    r.IsPublicRequested,
			"public_scope_confirmed": r.PublicScopeConfirmed,
			"public_approved_at":     approvedAt,
			"public_revoked_at":      revokedAt,
			// 可见性由服务端按公开墙同一套条件算出，前端不要自己拼。
			"public_visible": publicCheckinVisible(&t, &rows[i], pc.CurrentStudent.ClassID, now),
			"created_at":     r.CreatedAt.UTC().Format(time.RFC3339),
		}
	}
	return map[string]any{"list": list, "total": total}, nil
}

// ==================== 公开申请 / 取消 / 班级公开墙 ====================

// lockCheckinForParentWrite 是家长提交写路径的公共前置：定位 → 锁任务行 → 锁提交行。
// scope 为空时只按园所收窄（公开取消允许转班后撤回）；C5 写路径传 taskScopeQuery，
// 额外要求任务对当前孩子仍可见。锁序固定为 parent_tasks → task_check_ins。
func lockCheckinForParentWrite(
	ctx context.Context,
	tx *gorm.DB,
	pc *ParentPortalContext,
	checkinID uint64,
	scope func(*gorm.DB) *gorm.DB,
) (*domain.ParentTask, *domain.TaskCheckIn, *checkinLocate, error) {
	if pc.CurrentStudent == nil {
		return nil, nil, nil, ErrParentInvalidParams
	}
	loc, err := locateCheckin(ctx, tx, checkinID)
	if err != nil {
		if errors.Is(err, errTaskNotFound) {
			return nil, nil, nil, ErrParentNotFound
		}
		return nil, nil, nil, err
	}
	if loc.KindergartenID != pc.KindergartenID {
		return nil, nil, nil, ErrParentNotFound
	}
	if loc.StudentID != pc.CurrentStudent.ID {
		return nil, nil, nil, ErrParentForbidden
	}
	query := tx
	if scope != nil {
		query = scope(tx)
	}
	var t domain.ParentTask
	if err := query.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND kindergarten_id = ?", loc.TaskID, pc.KindergartenID).First(&t).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil, nil, ErrParentNotFound
		}
		return nil, nil, nil, err
	}
	var c domain.TaskCheckIn
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND task_id = ? AND student_id = ?", checkinID, t.ID, pc.CurrentStudent.ID).
		First(&c).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, nil, nil, ErrParentNotFound
		}
		return nil, nil, nil, err
	}
	return &t, &c, loc, nil
}

// lockCheckinForPublic 刻意不套 taskScopeQuery：孩子转班后仍必须能撤下自己的公开内容。
// 「任务是否还能公开」只在申请时校验；取消/撤回永远可用。
func (s *ParentPortalService) lockCheckinForPublic(ctx context.Context, tx *gorm.DB, pc *ParentPortalContext, checkinID uint64) (*domain.ParentTask, *domain.TaskCheckIn, *checkinLocate, error) {
	return lockCheckinForParentWrite(ctx, tx, pc, checkinID, nil)
}

// RequestPublicCheckin 家长申请把这条提交公开到班级墙。
// 申请不等于公开：清空旧批准与旧确认，等老师重新审核。
func (s *ParentPortalService) RequestPublicCheckin(ctx context.Context, pc *ParentPortalContext, checkinID uint64) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}
	now := time.Now().In(shanghaiLoc())
	var out map[string]any
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		t, c, loc, err := s.lockCheckinForPublic(ctx, tx, pc, checkinID)
		if err != nil {
			return err
		}
		// 申请必须落在「这个孩子当前可见的任务」上：转班后原班级任务不再属于他，
		// 提交回来只会让内容出现在一个他已经不属于的班级墙上。
		//
		// 契约把「任务仍属于孩子当前班级」列为允许条件（不满足 → 422）；
		// 任务指向别的孩子属于「不可见」，仍按 404，避免泄漏任务存在性。
		// 园所相等由 lockCheckinForPublic 的锁条件保证，这里只做防御。
		if t.KindergartenID != pc.KindergartenID ||
			(t.TargetStudentID > 0 && t.TargetStudentID != pc.CurrentStudent.ID) {
			return ErrParentNotFound
		}
		// 撤回后的内容只保留为历史，不能重新进入审核与公开展示链路。
		if c.WithdrawnAt != nil {
			return ErrTaskPublicNotAllowed
		}
		if t.ClassID != pc.CurrentStudent.ClassID {
			return ErrTaskPublicNotAllowed
		}
		// 个体任务与未开启公开的任务根本不该有公开入口；已结束/未开始的任务
		// 放上去也永远不会出现在墙上——直接拒绝比静默排进审核队列更诚实。
		if !t.AllowPublic || t.TargetStudentID > 0 {
			return ErrTaskPublicNotAllowed
		}
		if !taskWithinOriginalWindow(t, now) {
			return ErrTaskPublicNotAllowed
		}
		// 一键完成（无文字、无媒体）没有可公开的内容：直接拒绝，不要让它进审核队列。
		// 已批准的重复申请是幂等空操作，维持原行为（历史数据也能照常撤回）。
		if publicCheckinStatus(c) != TaskPublicApproved && !checkinHasPublicContent(c) {
			return ErrTaskPublicEmptyContent
		}
		// 已批准且未撤回时重复点击是幂等空操作：不能把已经公开的内容打回待审核，
		// 否则家长手滑点两下，墙上的记录就消失了。
		if publicCheckinStatus(c) != TaskPublicApproved {
			if err := tx.Model(&domain.TaskCheckIn{}).Where("id = ?", c.ID).
				Updates(publicRequestUpdates()).Error; err != nil {
				return err
			}
			var fresh domain.TaskCheckIn
			if err := tx.Where("id = ?", c.ID).First(&fresh).Error; err != nil {
				return err
			}
			c = &fresh
		}
		out = publicCheckinView(t, c, loc.StudentClassID, now)
		return nil
	})
	if isTaskLockConflict(err) {
		return nil, ErrTaskBusy
	}
	if err != nil {
		return nil, err
	}
	return out, nil
}

// CancelPublicCheckin 家长取消公开申请（也用于撤下已公开的内容）。
func (s *ParentPortalService) CancelPublicCheckin(ctx context.Context, pc *ParentPortalContext, checkinID uint64) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}
	now := time.Now().In(shanghaiLoc())
	var out map[string]any
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		t, c, loc, err := s.lockCheckinForPublic(ctx, tx, pc, checkinID)
		if err != nil {
			return err
		}
		// 从未申请 / 已取消：幂等空操作，不刷新 public_revoked_at
		// （否则每点一次取消都会产生一条「新撤回」记录）。
		switch publicCheckinStatus(c) {
		case TaskPublicPending, TaskPublicApproved:
			// 审计留痕：公开状态会把审核人清空，日志保留「谁批准过、谁撤下」。
			priorStatus := publicCheckinStatus(c)
			priorApprover := c.PublicApprovedBy
			if err := tx.Model(&domain.TaskCheckIn{}).Where("id = ?", c.ID).
				Updates(publicRevokeUpdates(now)).Error; err != nil {
				return err
			}
			var fresh domain.TaskCheckIn
			if err := tx.Where("id = ?", c.ID).First(&fresh).Error; err != nil {
				return err
			}
			c = &fresh
			detail := fmt.Sprintf("task_id=%d prior_status=%s", t.ID, priorStatus)
			if priorApprover > 0 {
				detail += fmt.Sprintf(" approved_by=%d", priorApprover)
			}
			if err := tx.Create(publicAuditEntry(
				pc.KindergartenID, pc.UserID, PublicAuditCancel, "task_check_in", c.ID, detail,
			)).Error; err != nil {
				return err
			}
		}
		out = publicCheckinView(t, c, loc.StudentClassID, now)
		return nil
	})
	if isTaskLockConflict(err) {
		return nil, ErrTaskBusy
	}
	if err != nil {
		return nil, err
	}
	return out, nil
}

// publicWallRow 公开墙一行。
type publicWallRow struct {
	CheckinID     uint64    `gorm:"column:checkin_id"`
	TaskID        uint64    `gorm:"column:task_id"`
	TaskTitle     string    `gorm:"column:task_title"`
	StudentID     uint64    `gorm:"column:student_id"`
	StudentName   string    `gorm:"column:student_name"`
	StudentAvatar string    `gorm:"column:student_avatar"`
	Date          time.Time `gorm:"column:date"`
	Content       string    `gorm:"column:content"`
	MediaURL      string    `gorm:"column:media_url"`
	CreatedAt     time.Time `gorm:"column:created_at"`
}

// publicWallQuery 构建公开墙查询。每次调用都新建一个 *gorm.DB：
// 同一个对象先 Count 再 Select 会被 GORM 的 Statement 复用污染（SELECT 子句残留），
// 所以这里做成工厂而不是在调用方复用它。
//
// `st.class_id = t.class_id` 是第九条之外的**安全补强**（D7「公开范围：本班家长可见」）：
//   - 孩子转班后，原班级墙不得继续展示他的内容；
//   - 管理员把任务改派到别的班（7.1 的结构字段锁定落地前可达）时，
//     原班孩子的照片/文字不得出现在新班家长面前。
//
// 左连接下学生缺失或已软删会得到 NULL，条件自然不成立。
func (s *ParentPortalService) publicWallQuery(ctx context.Context, pc *ParentPortalContext, today string) *gorm.DB {
	return s.db.WithContext(ctx).Table("task_check_ins AS c").
		Joins("INNER JOIN parent_tasks AS t ON t.id = c.task_id AND t.deleted_at IS NULL").
		Joins("LEFT JOIN students AS st ON st.id = c.student_id AND st.deleted_at IS NULL").
		Where("c.deleted_at IS NULL").
		Where("c.withdrawn_at IS NULL").
		Where("st.class_id = t.class_id").
		Where("t.kindergarten_id = ? AND t.class_id = ?", pc.KindergartenID, pc.CurrentStudent.ClassID).
		Where("t.allow_public = ? AND t.target_student_id = 0 AND t.status = 1", true).
		Where("t.end_date >= ?", today).
		Where("c.is_public_requested = ? AND c.public_scope_confirmed = ?", true, true).
		Where("c.public_approved_at IS NOT NULL AND c.public_revoked_at IS NULL")
}

// PublicWall 本班公开墙。可见条件逐字对应 design D7 / tasks 4.3。
//
// 用 Table(...) 手写查询时 GORM **不会**自动补软删除条件，c/t/st 三张表的
// deleted_at IS NULL 都必须自己写（handoff §12.2 的同类坑）。
func (s *ParentPortalService) PublicWall(ctx context.Context, pc *ParentPortalContext, page, pageSize int) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}
	now := time.Now().In(shanghaiLoc())
	today := now.Format("2006-01-02")
	var total int64
	if err := s.publicWallQuery(ctx, pc, today).Count(&total).Error; err != nil {
		log.L(ctx).Error("parent public wall count failed", "err", err)
		return nil, err
	}
	var rows []publicWallRow
	if err := s.publicWallQuery(ctx, pc, today).
		Select("c.id AS checkin_id, c.task_id, t.title AS task_title, c.student_id, " +
			"st.name AS student_name, st.avatar AS student_avatar, c.date, c.content, c.media_url, c.created_at").
		Order("c.created_at DESC, c.id DESC").
		Offset((page - 1) * pageSize).Limit(pageSize).
		Scan(&rows).Error; err != nil {
		log.L(ctx).Error("parent public wall list failed", "err", err)
		return nil, err
	}
	list := make([]map[string]any, 0, len(rows))
	for _, r := range rows {
		list = append(list, map[string]any{
			"checkin_id": r.CheckinID, "task_id": r.TaskID, "task_title": r.TaskTitle,
			"student": map[string]any{"id": r.StudentID, "name": r.StudentName, "avatar": r.StudentAvatar},
			"date":    r.Date.Format("2006-01-02"), "content": r.Content, "media_url": r.MediaURL,
			"created_at": r.CreatedAt.UTC().Format(time.RFC3339),
		})
	}
	return map[string]any{"list": list, "total": total, "page": page, "page_size": pageSize}, nil
}

// ReactToResponse 家长对老师回应做一键反馈（child_happy / received / thanks）。
//
// 反馈按 (response_id, user_id) 唯一，所以同一条汇总回应可以被多个家庭分别反馈、
// 同一家长可以改自己的那一行，互不覆盖。
//
// 权限：该回应下必须挂着这个家长自己孩子的提交。专属园按当前在读任务范围和绑定核验。
// 不按 CurrentStudent 收窄，是因为一条 period 回应可能同时覆盖同一家长两个孩子的提交，
// 限定到某个孩子会逼家长对同一条回应反馈两次。
func (s *ParentPortalService) ReactToResponse(ctx context.Context, pc *ParentPortalContext, responseID uint64, reaction string) (map[string]any, error) {
	if !validTaskReaction(reaction) {
		return nil, ErrParentInvalidParams
	}
	// 权限校验与写入必须在同一个事务里、并锁住任务行：否则并发的 DeleteTask 可以在
	// 校验通过之后把回应软删、再让本请求写下一行指向已删回应的反馈。
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var resp domain.TaskResponse
		if err := tx.Where("id = ? AND kindergarten_id = ?", responseID, pc.KindergartenID).First(&resp).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrParentNotFound
			}
			return err
		}
		// 锁任务行：与 DeleteTask 的级联删除串行。
		var task domain.ParentTask
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Where("id = ? AND deleted_at IS NULL", resp.TaskID).First(&task).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrParentNotFound
			}
			return err
		}
		// 拿到任务锁后**当前读**确认回应仍然活着（上面那次 First 可能是快照读）。
		var live domain.TaskResponse
		if err := tx.Clauses(clause.Locking{Strength: "SHARE"}).
			Where("id = ? AND deleted_at IS NULL", responseID).First(&live).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrParentNotFound
			}
			return err
		}
		mine, err := s.reactionAllowed(ctx, tx, responseID, pc.UserID, pc.KindergartenID, &task)
		if err != nil {
			return err
		}
		if !mine {
			return ErrParentForbidden
		}
		// upsert：并发/重复点击不应 500，也不该产生第二行。
		//
		// 唯一键是 (response_id, user_id)，**不含 deleted_at**：一旦将来加了「取消反馈」把行软删除，
		// 这条 upsert 会命中那行已软删的记录、只改 reaction 而 deleted_at 仍非空，家长端就再也
		// 看不到自己的反馈（与 growth_likes 的历史回归同型）。所以这里顺手把 deleted_at 清空。
		row := domain.TaskResponseReaction{
			KindergartenID: pc.KindergartenID, ResponseID: responseID, UserID: pc.UserID, Reaction: reaction,
		}
		if err := tx.Clauses(clause.OnConflict{
			Columns: []clause.Column{{Name: "response_id"}, {Name: "user_id"}},
			DoUpdates: clause.Assignments(map[string]any{
				"reaction": reaction, "deleted_at": nil, "updated_at": time.Now(),
			}),
		}).Create(&row).Error; err != nil {
			log.L(ctx).Error("parent reaction upsert failed", "response", responseID, "err", err)
			return err
		}
		return nil
	})
	if isTaskLockConflict(err) {
		return nil, ErrTaskBusy
	}
	if err != nil {
		return nil, err
	}
	return map[string]any{"response_id": responseID, "reaction": reaction}, nil
}

// reactionAllowed 判断该家长能否对这条回应反馈：
// 主回应看提交的 response_id，补充回应看 task_response_supplements 关系；
// 共享园沿用「提交人本人」或「与该孩子有绑定关系的家长」。
func (s *ParentPortalService) reactionAllowed(ctx context.Context, tx *gorm.DB, responseID, userID, kg uint64, task *domain.ParentTask) (bool, error) {
	if _, dedicated := sessionFrom(ctx); dedicated {
		if task.KindergartenID != kg {
			return false, nil
		}
		// 反馈属于家长，可能覆盖同园多个孩子。锁定仍有任务资格的实际提交和
		// 当前绑定，不能借另一个在读孩子的会话沿用已撤销的提交人身份。
		var ids []uint64
		err := tx.WithContext(ctx).Raw(`
			SELECT c.id FROM task_check_ins c
			JOIN students st ON st.id = c.student_id AND st.kindergarten_id = ?
				AND st.deleted_at IS NULL AND st.status = 1
			JOIN classes cl ON cl.id = st.class_id AND cl.kindergarten_id = st.kindergarten_id
				AND cl.deleted_at IS NULL AND cl.status = 1
			JOIN student_parents sp ON sp.student_id = st.id AND sp.user_id = ? AND sp.deleted_at IS NULL
			LEFT JOIN task_response_supplements extra ON extra.check_in_id = c.id
				AND extra.kindergarten_id = ? AND extra.response_id = ? AND extra.deleted_at IS NULL
			WHERE c.task_id = ? AND c.deleted_at IS NULL
				AND ((? = 0 AND st.class_id = ?) OR st.id = ?)
				AND (c.response_id = ? OR extra.id IS NOT NULL)
			LIMIT 1 FOR SHARE`, kg, userID, kg, responseID, task.ID,
			task.TargetStudentID, task.ClassID, task.TargetStudentID, responseID).Scan(&ids).Error
		return len(ids) > 0, err
	}
	var mine int64
	if err := tx.Model(&domain.TaskCheckIn{}).
		Where("response_id = ? AND user_id = ?", responseID, userID).Count(&mine).Error; err != nil {
		log.L(ctx).Error("parent reaction permission check failed", "scope", "main", "response", responseID, "err", err)
		return false, err
	}
	binding := "EXISTS (SELECT 1 FROM student_parents sp WHERE sp.student_id = c.student_id AND sp.user_id = ? AND sp.deleted_at IS NULL)"
	if mine == 0 {
		if err := tx.Table("task_check_ins AS c").
			Where("c.response_id = ? AND c.deleted_at IS NULL", responseID).
			Where("c.user_id = ? OR "+binding, userID, userID).
			Count(&mine).Error; err != nil {
			log.L(ctx).Error("parent reaction permission check failed", "scope", "main_co_parent", "response", responseID, "err", err)
			return false, err
		}
	}
	if mine == 0 {
		if err := tx.Table("task_response_supplements AS s").
			Joins("INNER JOIN task_check_ins AS c ON c.id = s.check_in_id AND c.deleted_at IS NULL").
			Where("s.response_id = ? AND s.deleted_at IS NULL", responseID).
			Where("c.user_id = ? OR "+binding, userID, userID).
			Count(&mine).Error; err != nil {
			log.L(ctx).Error("parent reaction permission check failed", "scope", "supplement", "response", responseID, "err", err)
			return false, err
		}
	}
	return mine > 0, nil
}

// ==================== Points & Achievements ====================

// weekBoundsShanghai 返回本周一 00:00 到下周一 00:00（园所时区）。
//
// 与 monthBoundsShanghai 同口径：跨端「本周」按园所本地周计算，不能用服务器时区。
// Go 的 Weekday 以周日=0 开头，园所周从周一算，周日归入前一个周一。
func weekBoundsShanghai(now time.Time) (from, toExclusive time.Time) {
	loc := shanghaiLoc()
	n := now.In(loc)
	offset := (int(n.Weekday()) + 6) % 7
	y, m, d := n.Date()
	from = time.Date(y, m, d, 0, 0, 0, 0, loc).AddDate(0, 0, -offset)
	toExclusive = from.AddDate(0, 0, 7)
	return
}

// parentPointsLevel 总分档位。仓库无等级表（无 Level 模型、无阈值来源），
// 这里只是历史遗留的 1–3 档粗分；next_level_points / level_icon 固定降级（见 PointsOverview）。
func parentPointsLevel(total int) (int, string) {
	switch {
	case total >= 500:
		return 3, "积分达人"
	case total >= 200:
		return 2, "活跃家长"
	default:
		return 1, "新手上路"
	}
}

// competitionRanks 给「已按积分降序、学生 id 升序」的行计算名次，并列取最小名次（1,2,2,4）。
// 概览的 rank_in_class 与排行榜的 rank 共用这一份规则，避免两处口径漂移。
func competitionRanks(rows []repository.ClassStudentPointsRow) []int {
	ranks := make([]int, len(rows))
	rank := 0
	var lastPoints int64
	for i, row := range rows {
		if i == 0 || row.Points != lastPoints {
			rank = i + 1
			lastPoints = row.Points
		}
		ranks[i] = rank
	}
	return ranks
}

// rankInClass 返回学生在班级周积分榜中的名次；学生不在 rows 里（非在读 / 班级不符）返回 0。
func rankInClass(rows []repository.ClassStudentPointsRow, studentID uint64) int {
	ranks := competitionRanks(rows)
	for i, row := range rows {
		if row.StudentID == studentID {
			return ranks[i]
		}
	}
	return 0
}

func (s *ParentPortalService) PointsOverview(ctx context.Context, pc *ParentPortalContext) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}
	student := pc.CurrentStudent

	// 没有账户是正常的（新生未产生积分），只有真正的库错误才上抛。
	var account domain.PointAccount
	if err := s.db.WithContext(ctx).Where("student_id = ?", student.ID).First(&account).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	totalPoints := account.TotalPoints - account.UsedPoints
	level, levelName := parentPointsLevel(totalPoints)

	now := time.Now()
	weekFrom, weekTo := weekBoundsShanghai(now)
	monthFrom, monthTo := monthBoundsShanghai(now)
	thisWeek, err := s.points.SumEarnedPointsInRange(ctx, student.ID, weekFrom, weekTo)
	if err != nil {
		return nil, err
	}
	thisMonth, err := s.points.SumEarnedPointsInRange(ctx, student.ID, monthFrom, monthTo)
	if err != nil {
		return nil, err
	}

	classTotal, rank := 0, 0
	if pc.Class != nil {
		rows, err := s.points.ClassStudentsEarnedPoints(ctx, pc.KindergartenID, pc.Class.ID, weekFrom, weekTo)
		if err != nil {
			return nil, err
		}
		classTotal = len(rows)
		rank = rankInClass(rows, student.ID)
	}

	return map[string]any{
		"student":      map[string]any{"id": student.ID, "name": student.Name, "avatar": student.Avatar},
		"total_points": totalPoints,
		"level":        level, "level_name": levelName,
		// 等级进度暂未启用：仓库没有等级模型与阈值来源，不臆造规则（B16）。
		// 前端据 next_level_points == 0 隐藏进度条。
		"level_icon":        "",
		"next_level_points": int64(0),
		"rank_in_class":     rank,
		"class_total":       classTotal,
		"this_week":         thisWeek,
		"this_month":        thisMonth,
	}, nil
}

// PointsHistory 家长端积分流水。
// typeFilter 支持 earn / spend / all（缺省或未知值都按全部处理，与 admin 列表一致）。
func (s *ParentPortalService) PointsHistory(ctx context.Context, pc *ParentPortalContext, typeFilter string, page, pageSize int) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}
	var typeEarn *bool
	switch strings.ToLower(strings.TrimSpace(typeFilter)) {
	case "earn":
		v := true
		typeEarn = &v
	case "spend":
		v := false
		typeEarn = &v
	}

	offset := (page - 1) * pageSize
	rows, total, err := s.points.ListStudentTransactions(ctx, pc.CurrentStudent.ID, typeEarn, offset, pageSize)
	if err != nil {
		return nil, err
	}

	// 恒返回非 nil 切片：空页是 [] 而不是 null，前端按 length 渲染空态。
	list := make([]map[string]any, 0, len(rows))
	for _, r := range rows {
		typ, typeLabel := "earn", "获得"
		if r.Points < 0 {
			typ, typeLabel = "spend", "消耗"
		}
		// amount 带符号（获得为正、消耗为负），与 balance（该笔后余额）都由流水行直接给出。
		list = append(list, map[string]any{
			"id":           r.ID,
			"type":         typ,
			"type_label":   typeLabel,
			"source":       r.Source,
			"source_label": pointSourceLabel(r.Source),
			"description":  r.Description,
			"amount":       r.Points,
			"balance":      r.Balance,
			"reference_id": r.ReferenceID,
			"created_at":   r.CreatedAt.UTC().Format(time.RFC3339),
		})
	}
	return map[string]any{"list": list, "total": total, "page": page, "page_size": pageSize}, nil
}

// Leaderboard 班级本周积分榜。period 固定 weekly——契约与设计均无月榜/总榜。
// 榜单包含全体在读学生（零积分也在列），前 20 名进 list；
// my_rank / my_points 按全班全量计算，自己排在 20 名开外也能拿到真实名次。
func (s *ParentPortalService) Leaderboard(ctx context.Context, pc *ParentPortalContext) (map[string]any, error) {
	if pc.Class == nil {
		return map[string]any{
			"period": "weekly", "list": []any{},
			"my_rank": 0, "my_points": int64(0), "class_total": 0,
		}, nil
	}

	weekFrom, weekTo := weekBoundsShanghai(time.Now())
	rows, err := s.points.ClassStudentsEarnedPoints(ctx, pc.KindergartenID, pc.Class.ID, weekFrom, weekTo)
	if err != nil {
		return nil, err
	}

	const leaderboardLimit = 20
	list := make([]map[string]any, 0, leaderboardLimit)
	ranks := competitionRanks(rows)
	myRank, myPoints := 0, int64(0)
	for i, row := range rows {
		rank := ranks[i]
		isSelf := pc.CurrentStudent != nil && row.StudentID == pc.CurrentStudent.ID
		if isSelf {
			myRank, myPoints = rank, row.Points
		}
		if i < leaderboardLimit {
			list = append(list, map[string]any{
				"rank":    rank,
				"student": map[string]any{"id": row.StudentID, "name": row.Name, "avatar": row.Avatar},
				"points":  row.Points,
				"is_self": isSelf,
			})
		}
	}
	return map[string]any{
		"period": "weekly", "list": list,
		"my_rank": myRank, "my_points": myPoints, "class_total": len(rows),
	}, nil
}

func (s *ParentPortalService) ListAchievements(ctx context.Context, pc *ParentPortalContext) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}
	// 取得授予记录（含见证 log_id），而不是只取 achievement_id 集合
	var grants []domain.StudentAchievement
	s.db.WithContext(ctx).Where("student_id = ?", pc.CurrentStudent.ID).Find(&grants)
	earnedByAch := make(map[uint64]*domain.StudentAchievement, len(grants))
	for i := range grants {
		earnedByAch[grants[i].AchievementID] = &grants[i]
	}

	var all []domain.Achievement
	// 必须按园所过滤：不加的话会把其他园所配置的成就一并返回，
	// total_count / not_earned 都会串租户（CLAUDE.md：业务表全带 kindergarten_id）。
	s.db.WithContext(ctx).Where("kindergarten_id = ?", pc.KindergartenID).Find(&all)
	earned := make([]map[string]any, 0)
	notEarned := make([]map[string]any, 0)
	for _, a := range all {
		// 字段名与契约 / admin 侧对齐：icon_url（不是 icon）、description
		// （家长端 points/index.vue 渲染 a.description，之前实现没返回 → 永远空白）
		m := map[string]any{
			"id":          a.ID,
			"name":        a.Name,
			"description": a.Description,
			"icon_url":    a.Icon,
			"category":    a.Category,
			"points":      a.Points,
		}
		if g, ok := earnedByAch[a.ID]; ok {
			// log_id 可空：未绑定见证的授予，徽章不出现在任何成长记录卡片上
			if g.LogID != nil && *g.LogID != 0 {
				m["log_id"] = *g.LogID
			}
			m["earned_at"] = g.AchievedAt.UTC().Format(time.RFC3339)
			earned = append(earned, m)
		} else {
			notEarned = append(notEarned, m)
		}
	}
	return map[string]any{"earned": earned, "not_earned": notEarned, "earned_count": len(earned), "total_count": len(all)}, nil
}

// ==================== Feedback ====================

type ParentFeedbackInput struct {
	Category string `json:"category"`
	Content  string `json:"content"`
	Contact  string `json:"contact"`
	Images   string `json:"images"`
}

// feedbackCategoryLabel 反馈类型中文标签。未知值原样返回，而不是吞成空串——
// 库里可能有历史/脏值，家长至少能看到自己选过的原值（B16）。
func feedbackCategoryLabel(category string) string {
	switch strings.ToLower(strings.TrimSpace(category)) {
	case "suggestion":
		return "建议"
	case "complaint":
		return "投诉"
	case "bug":
		return "问题"
	default:
		return category
	}
}

// feedbackStatusLabel 与契约一致：0 已提交 / 1 已回复 / 2 已关闭。
func feedbackStatusLabel(status int8) string {
	switch status {
	case 1:
		return "已回复"
	case 2:
		return "已关闭"
	default:
		return "已提交"
	}
}

func (s *ParentPortalService) ListFeedback(ctx context.Context, pc *ParentPortalContext, page, pageSize int) (map[string]any, error) {
	offset := (page - 1) * pageSize
	var total int64
	if err := s.db.WithContext(ctx).Model(&domain.Feedback{}).
		Where("kindergarten_id = ? AND user_id = ?", pc.KindergartenID, pc.UserID).
		Count(&total).Error; err != nil {
		return nil, err
	}
	var rows []domain.Feedback
	if err := s.db.WithContext(ctx).Where("kindergarten_id = ? AND user_id = ?", pc.KindergartenID, pc.UserID).Order("created_at DESC, id DESC").Offset(offset).Limit(pageSize).Find(&rows).Error; err != nil {
		return nil, err
	}
	list := make([]map[string]any, len(rows))
	for i, r := range rows {
		// replied_at 落库是长文本（暂无生产回复入口，直接改库的演示数据也走这里）。
		// 空串按「未回复」处理，避免前端渲染出一个空白时间。
		var repliedAt any
		if r.RepliedAt != nil {
			if v := strings.TrimSpace(*r.RepliedAt); v != "" {
				repliedAt = v
			}
		}
		list[i] = map[string]any{
			"id": r.ID, "category": r.Category, "category_label": feedbackCategoryLabel(r.Category),
			"content": r.Content,
			"status":  r.Status, "status_label": feedbackStatusLabel(r.Status),
			"reply": r.Reply, "replied_at": repliedAt,
			"created_at": r.CreatedAt.UTC().Format(time.RFC3339),
		}
	}
	return map[string]any{"list": list, "total": total, "page": page, "page_size": pageSize}, nil
}

func (s *ParentPortalService) CreateFeedback(ctx context.Context, pc *ParentPortalContext, req ParentFeedbackInput) (map[string]any, error) {
	if strings.TrimSpace(req.Content) == "" {
		return nil, ErrParentInvalidParams
	}
	fb := &domain.Feedback{
		KindergartenID: pc.KindergartenID, UserID: pc.UserID,
		Category: req.Category, Content: strings.TrimSpace(req.Content),
		Contact: req.Contact, Images: req.Images, Status: 0,
	}
	if err := s.db.WithContext(ctx).Create(fb).Error; err != nil {
		return nil, err
	}
	return map[string]any{"id": fb.ID, "status": 0, "status_label": feedbackStatusLabel(0), "created_at": fb.CreatedAt.UTC().Format(time.RFC3339)}, nil
}

// ==================== Student Bind/Unbind ====================

func (s *ParentPortalService) BindStudent(ctx context.Context, pc *ParentPortalContext, studentNo string) (map[string]any, error) {
	studentNo = strings.TrimSpace(studentNo)
	if !parentStudentNoPattern.MatchString(studentNo) {
		return nil, ErrParentInvalidParams
	}
	var student domain.Student
	sp := domain.StudentParent{UserID: pc.UserID, Relation: domain.RelationOther}
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		// 只有共享园保留学号自助绑定。先锁定本园通道与家长角色，避免园方
		// 改变通道或撤销成员后，旧请求仍能新增或恢复关系，也不泄露学号是否存在。
		var kg domain.Kindergarten
		err := tx.Clauses(clause.Locking{Strength: "SHARE"}).
			Select("kindergartens.app_channel").
			Joins("JOIN user_roles ur ON ur.kindergarten_id = kindergartens.id AND ur.user_id = ? AND ur.role = 'parent' AND ur.deleted_at IS NULL", pc.UserID).
			Where("kindergartens.id = ?", pc.KindergartenID).Take(&kg).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrParentForbidden
		}
		if err != nil {
			return err
		}
		if kg.AppChannel != domain.AppChannelShared {
			return ErrParentForbidden
		}
		var matches []domain.Student
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("student_no = ? AND kindergarten_id = ?", studentNo, pc.KindergartenID).Limit(2).Find(&matches).Error; err != nil {
			return err
		}
		if len(matches) == 0 {
			return ErrParentStudentNotFound
		}
		if len(matches) > 1 {
			return ErrParentStudentAmbiguous
		}
		// 先拒绝重复学号，避免把旧学号静默匹配至另一名孩子。
		if matches[0].Status == parentStudentStatusLeft {
			return ErrParentStudentNotFound
		}
		student = matches[0]
		sp.StudentID = student.ID
		var existing domain.StudentParent
		err = tx.Unscoped().Clauses(clause.Locking{Strength: "UPDATE"}).Where("student_id = ? AND user_id = ?", student.ID, pc.UserID).First(&existing).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return tx.Create(&sp).Error
		}
		if err != nil {
			return err
		}
		if !existing.DeletedAt.Valid {
			return ErrParentStudentAlreadyBound
		}
		// 自助重绑不继承原主要监护人标记，保留关系主键和原始创建时间。
		sp.CreatedAt = existing.CreatedAt
		res := tx.Unscoped().Model(&existing).Where("deleted_at IS NOT NULL").Updates(map[string]any{
			"deleted_at": nil, "relation": domain.RelationOther, "is_primary": false,
		})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return ErrParentStudentAlreadyBound
		}
		return nil
	})
	if err != nil {
		return nil, err
	}

	className := ""
	if class, err := s.classes.FindByID(ctx, pc.KindergartenID, student.ClassID); err == nil && class != nil {
		className = class.Name
	}
	return map[string]any{
		"student": map[string]any{
			"id": student.ID, "name": student.Name, "avatar": student.Avatar,
			"class_name": className, "relation": string(domain.RelationOther),
		},
		"created_at": sp.CreatedAt.UTC().Format(time.RFC3339),
	}, nil
}

func (s *ParentPortalService) UnbindStudent(ctx context.Context, pc *ParentPortalContext, id uint64) error {
	if pc == nil || pc.KindergartenID == 0 || pc.UserID == 0 || id == 0 {
		return ErrParentNotFound
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		m, dedicated := sessionFrom(ctx)
		if dedicated {
			if err := m.lockGrant(tx, pc.UserID, pc.KindergartenID, domain.ClientRoleParent); err != nil {
				return err
			}
			st := pc.CurrentStudent
			if st == nil || id != st.ID || (st.Status != 1 && st.Status != parentStudentStatusLeft) {
				return ErrParentNotFound
			}
			if st.Status == parentStudentStatusLeft {
				tx = tx.InstanceSet(withdrawnUnbindKey, withdrawnUnbind{student: id, class: st.ClassID})
			}
			// A withdrawn child may still have a link to remove. lockGrant
			// independently requires a current assignment. Revoke this writer
			// in the same statement that unlinks the explicitly selected child.
			res := tx.Exec(`UPDATE student_parents sp
    JOIN students st ON st.id=sp.student_id AND st.kindergarten_id=? AND st.deleted_at IS NULL AND st.status=? AND st.class_id=?
    JOIN classes c ON c.id=st.class_id AND c.kindergarten_id=st.kindergarten_id AND c.deleted_at IS NULL
    JOIN dedicated_contacts dc ON dc.user_id=sp.user_id AND dc.kindergarten_id=st.kindergarten_id
    AND dc.role='parent' AND dc.id=? AND dc.auth_version=? AND dc.active=1 AND dc.confirmed=1
    SET sp.deleted_at=NOW(3),dc.auth_version=dc.auth_version+1
    WHERE sp.student_id=? AND sp.user_id=? AND sp.deleted_at IS NULL`,
				pc.KindergartenID, st.Status, st.ClassID, m.proof.ContactID, m.proof.MemberVersion, id, pc.UserID)
			if res.Error != nil {
				return res.Error
			}
			if res.RowsAffected != 2 {
				return ErrParentNotFound
			}
			return nil
		}
		students := tx.Model(&domain.Student{}).Select("id").Where("kindergarten_id = ?", pc.KindergartenID).
			Where(`EXISTS (SELECT 1 FROM kindergartens k
				JOIN user_roles ur ON ur.kindergarten_id=k.id AND ur.user_id=? AND ur.role='parent' AND ur.deleted_at IS NULL
				WHERE k.id=students.kindergarten_id AND k.app_channel='shared' AND k.deleted_at IS NULL)`, pc.UserID)
		res := tx.Where("student_id = ? AND user_id = ? AND student_id IN (?)", id, pc.UserID, students).Delete(&domain.StudentParent{})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return ErrParentNotFound
		}
		return nil
	})
}

// ==================== Settings ====================

// parentSettings 是家长端 9 个布尔开关的强类型形态（6 通知 + 3 隐私）。
// 默认值与契约 11-settings 一致：任务提醒默认关，班内共享与向老师展示手机号默认开，
// 园外分享默认关（Phase 1 不呈现，仅落数据）。
//
// 旧 allow_growth_share 只在写入边界兼容（映射到班内共享），读取一律看
// AllowClassShare：迁移 SQL 已把旧值搬过去，运行时再兜底会把迁移后的显式关闭翻回开启。
type parentSettings struct {
	NoticePush         bool
	LeavePush          bool
	PickupPush         bool
	GrowthPush         bool
	TaskPush           bool
	AnnouncementPush   bool
	ShowPhoneToTeacher bool
	AllowClassShare    bool
	AllowExternalShare bool
}

func defaultParentSettings() parentSettings {
	return parentSettings{
		NoticePush:         true,
		LeavePush:          true,
		PickupPush:         true,
		GrowthPush:         true,
		TaskPush:           false,
		AnnouncementPush:   true,
		ShowPhoneToTeacher: true,
		AllowClassShare:    false,
		AllowExternalShare: false,
	}
}

func parentSettingsFromRow(row *domain.ParentSetting) parentSettings {
	return parentSettings{
		NoticePush:         row.NoticePush,
		LeavePush:          row.LeavePush,
		PickupPush:         row.PickupPush,
		GrowthPush:         row.GrowthPush,
		TaskPush:           row.TaskPush,
		AnnouncementPush:   row.AnnouncementPush,
		ShowPhoneToTeacher: row.ShowPhoneToTeacher,
		AllowClassShare:    row.AllowClassShare,
		AllowExternalShare: row.AllowExternalShare,
	}
}

func (ps parentSettings) applyTo(row *domain.ParentSetting) {
	row.NoticePush = ps.NoticePush
	row.LeavePush = ps.LeavePush
	row.PickupPush = ps.PickupPush
	row.GrowthPush = ps.GrowthPush
	row.TaskPush = ps.TaskPush
	row.AnnouncementPush = ps.AnnouncementPush
	row.ShowPhoneToTeacher = ps.ShowPhoneToTeacher
	row.AllowClassShare = ps.AllowClassShare
	row.AllowExternalShare = ps.AllowExternalShare
	// 旧列同步写入一个版本：回滚到旧代码时读到的班内共享值与新口径一致。
	row.AllowGrowthShare = ps.AllowClassShare
}

func (ps parentSettings) asResponse() map[string]any {
	return map[string]any{
		"notification": map[string]any{
			"notice_push":       ps.NoticePush,
			"leave_push":        ps.LeavePush,
			"pickup_push":       ps.PickupPush,
			"growth_push":       ps.GrowthPush,
			"task_push":         ps.TaskPush,
			"announcement_push": ps.AnnouncementPush,
		},
		"privacy": map[string]any{
			"show_phone_to_teacher": ps.ShowPhoneToTeacher,
			"allow_class_share":     ps.AllowClassShare,
			"allow_external_share":  ps.AllowExternalShare,
		},
	}
}

// apply 只接受契约里的两个分组和布尔项；其余一律报错而不是静默丢弃，
// 否则前端拼错字段名会「保存成功但值没变」。分组回传 null 视为不更新。
func (ps *parentSettings) apply(settings map[string]any) error {
	for group, raw := range settings {
		if group != "notification" && group != "privacy" {
			return fmt.Errorf("%w: 未知设置分组 %q", ErrParentInvalidParams, group)
		}
		if raw == nil {
			continue
		}
		groupMap, ok := raw.(map[string]any)
		if !ok {
			return fmt.Errorf("%w: %s 必须是对象", ErrParentInvalidParams, group)
		}
		for key, val := range groupMap {
			b, ok := val.(bool)
			if !ok {
				return fmt.Errorf("%w: %s.%s 必须是布尔", ErrParentInvalidParams, group, key)
			}
			// 新旧键同时出现时新键优先：map 迭代顺序随机，不能靠先后覆盖。
			if group == "privacy" && key == "allow_growth_share" {
				if _, hasNew := groupMap["allow_class_share"]; hasNew {
					continue
				}
			}
			if !ps.set(group, key, b) {
				return fmt.Errorf("%w: 未知设置项 %s.%s", ErrParentInvalidParams, group, key)
			}
		}
	}
	return nil
}

func (ps *parentSettings) set(group, key string, v bool) bool {
	switch group + "." + key {
	case "notification.notice_push":
		ps.NoticePush = v
	case "notification.leave_push":
		ps.LeavePush = v
	case "notification.pickup_push":
		ps.PickupPush = v
	case "notification.growth_push":
		ps.GrowthPush = v
	case "notification.task_push":
		ps.TaskPush = v
	case "notification.announcement_push":
		ps.AnnouncementPush = v
	case "privacy.show_phone_to_teacher":
		ps.ShowPhoneToTeacher = v
	case "privacy.allow_class_share":
		ps.AllowClassShare = v
	case "privacy.allow_external_share":
		ps.AllowExternalShare = v
	// 旧键兼容一个版本：映射到班内共享，不放宽成园外分享。
	case "privacy.allow_growth_share":
		ps.AllowClassShare = v
	default:
		return false
	}
	return true
}

// loadParentSettings 读 (user, kindergarten) 的设置；无记录返回默认值且不建行。
func (s *ParentPortalService) loadParentSettings(ctx context.Context, pc *ParentPortalContext) (parentSettings, error) {
	if pc == nil || pc.UserID == 0 || pc.KindergartenID == 0 {
		return parentSettings{}, ErrParentInvalidParams
	}
	var row domain.ParentSetting
	err := s.db.WithContext(ctx).
		Where("user_id = ? AND kindergarten_id = ?", pc.UserID, pc.KindergartenID).
		First(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return defaultParentSettings(), nil
	}
	if err != nil {
		return parentSettings{}, err
	}
	return parentSettingsFromRow(&row), nil
}

func (s *ParentPortalService) GetSettings(ctx context.Context, pc *ParentPortalContext) (map[string]any, error) {
	cur, err := s.loadParentSettings(ctx, pc)
	if err != nil {
		return nil, err
	}
	res := cur.asResponse()
	if len(pc.Students) > 0 {
		states, err := s.classShareStates(ctx, pc)
		if err != nil {
			return nil, err
		}
		res["class_share"] = states
	}
	return res, nil
}

func (s *ParentPortalService) UpdateSettings(ctx context.Context, pc *ParentPortalContext, settings map[string]any) error {
	if raw, ok := settings["class_share"]; ok {
		if len(settings) != 1 {
			return ErrParentInvalidParams
		}
		return s.changeClassShare(ctx, pc, raw)
	}
	cur, err := s.loadParentSettings(ctx, pc)
	if err != nil {
		return err
	}
	if len(settings) == 0 {
		return nil
	}
	next := cur
	if err := next.apply(settings); err != nil {
		return err
	}
	if next == cur {
		return nil // 没有实际变化（含 null 分组）不落库，也不凭空建行
	}
	row := domain.ParentSetting{UserID: pc.UserID, KindergartenID: pc.KindergartenID}
	next.applyTo(&row)
	// 唯一索引 (user_id, kindergarten_id) 上的 upsert：并发首写与重复保存都不会多出一行。
	if err := s.db.WithContext(ctx).Clauses(clause.OnConflict{
		Columns: []clause.Column{{Name: "user_id"}, {Name: "kindergarten_id"}},
		DoUpdates: clause.AssignmentColumns([]string{
			"notice_push", "leave_push", "pickup_push", "growth_push", "task_push",
			"announcement_push", "show_phone_to_teacher",
			"allow_growth_share", "allow_class_share", "allow_external_share", "updated_at",
		}),
	}).Create(&row).Error; err != nil {
		return err
	}
	return nil
}

// ==================== Home Overview ====================

// todayTaskState 统计当前孩子当前周期内尚未提交的有效任务数（tasks 2.7），
// 并选出「今晚一件事」的候选任务（G-38）。已结束/未开始由 taskIsActive 排除；
// 周期口径复用 taskPeriodCheckin，不在这里再写一份 daily/weekly/once 判断。
//
// 候选规则：未提交优先，按 created_at DESC, id DESC 取最新；全部已提交时取最新已提交；
// 无 active 任务返回 nil。返回 map 直接写进 overview 的 today_task，字段与契约一一对应。
func todayTaskState(ctx context.Context, db *gorm.DB, pc *ParentPortalContext, now time.Time) (int64, map[string]any, error) {
	if pc.CurrentStudent == nil {
		return 0, nil, nil
	}
	var tasks []domain.ParentTask
	if err := taskScopeQuery(db.WithContext(ctx).Model(&domain.ParentTask{}), pc).
		Where("status = 1").Order("created_at DESC, id DESC").Find(&tasks).Error; err != nil {
		return 0, nil, err
	}
	var pending int64
	var pendingTask *domain.ParentTask
	var pendingWithdrawn bool
	var submittedTask *domain.ParentTask
	var submittedCheckIn domain.TaskCheckIn
	for i := range tasks {
		t := &tasks[i]
		if !taskIsActive(t, now) {
			continue
		}
		checkin, submitted, err := taskPeriodCheckin(ctx, db, t, pc.CurrentStudent.ID, now)
		if err != nil {
			return 0, nil, err
		}
		if !submitted {
			pending++
			if pendingTask == nil {
				pendingTask = t
				pendingWithdrawn = checkin.WithdrawnAt != nil
			}
			continue
		}
		if submittedTask == nil {
			submittedTask = t
			submittedCheckIn = checkin
		}
	}

	chosen := pendingTask
	chosenSubmitted := false
	var chosenCheckIn domain.TaskCheckIn
	if chosen == nil {
		chosen = submittedTask
		chosenCheckIn = submittedCheckIn
		chosenSubmitted = chosen != nil
	}
	if chosen == nil {
		return pending, nil, nil
	}

	todayTask := map[string]any{
		"id": chosen.ID, "title": chosen.Title, "description": chosen.Description,
		"learning_link": chosen.LearningLink, "status": taskDisplayStatus(chosen, now),
		"end_date":                 chosen.EndDate.Format("2006-01-02"),
		"submitted_current_period": chosenSubmitted,
		"withdrawn_current_period": pendingWithdrawn,
		// 与任务列表同口径：responded 只看当前周期 check-in 的 response_id，
		// 补充回应不改变这一态。
		"responded":    chosenSubmitted && chosenCheckIn.ResponseID > 0,
		"submitted_at": nil,
	}
	if chosenSubmitted {
		todayTask["submitted_at"] = chosenCheckIn.CreatedAt.UTC().Format(time.RFC3339)
	}
	return pending, todayTask, nil
}

// pendingTaskCount 只保留计数语义，供既有调用与测试使用。
func pendingTaskCount(ctx context.Context, db *gorm.DB, pc *ParentPortalContext, now time.Time) (int64, error) {
	pending, _, err := todayTaskState(ctx, db, pc, now)
	return pending, err
}

func (s *ParentPortalService) HomeOverview(ctx context.Context, pc *ParentPortalContext) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}
	now := time.Now().In(shanghaiLoc())
	today := now.Format("2006-01-02")
	cn := ""
	if pc.Class != nil {
		cn = pc.Class.Name
	}

	studentsList := make([]map[string]any, len(pc.Students))
	for i, st := range pc.Students {
		cname := ""
		if st.Class != nil {
			cname = st.Class.Name
		}
		studentsList[i] = map[string]any{
			"id": st.ID, "name": st.Name, "avatar": st.Avatar,
			"class_name": cname, "class_id": st.ClassID,
			// relation 是 StudentParent 的关系码（father/mother/...），页面按码映射称呼；
			// relation_label 是服务端已映射好的文案，关系缺失时为「家长」。
			"relation":       pc.Relations[st.ID],
			"relation_label": parentRelationLabel(pc.Relations[st.ID]),
		}
	}

	daily, err := repository.NewAttendanceRepo(s.db).DailyRecords(ctx, pc.KindergartenID, nil, &pc.CurrentStudent.ID, teacherPortalDay(now))
	attendance := daily[pc.CurrentStudent.ID]
	attendanceStatus, attendanceLabel := "not_arrived", "未入园"
	if err != nil {
		// 查询失败时不能把未知状态当作未到园，也不能阻断其他首页内容。
		log.L(ctx).Error("home attendance unavailable", "err", err)
		attendance = repository.AttendanceRecordJoinRow{}
		attendanceStatus, attendanceLabel = "unknown", "出勤状态暂不可用"
	} else {
		switch attendance.Status {
		case domain.AttendancePresent, domain.AttendanceLate:
			attendanceStatus, attendanceLabel = "present", "已入园"
		case domain.AttendanceLeave:
			attendanceStatus, attendanceLabel = "leave", "已请假"
		}
	}
	arriveTime := ""
	if attendance.CheckInTime != nil && !attendance.CheckInTime.IsZero() {
		arriveTime = attendance.CheckInTime.In(shanghaiLoc()).Format("15:04")
	}
	var summary domain.StudentDailySummary
	s.db.WithContext(ctx).Where("student_id = ? AND date = ?", pc.CurrentStudent.ID, today).First(&summary)

	var newGrowthCount int64
	{
		visWhere, visArgs := growthLogVisibilityWhere(pc.KindergartenID, pc.Students, pc.CurrentStudent)
		s.db.WithContext(ctx).Model(&domain.GrowthDailyLog{}).
			Where(visWhere, visArgs...).
			Where("growth_daily_logs.date = ?", today).Count(&newGrowthCount)
	}
	var newNoticeCount int64
	repo, homeClassIDs := s.noticeFamily(ctx, pc)
	if pc.Class != nil {
		repo.FilterByTargetHit(s.db.WithContext(ctx).Model(&domain.Notice{}).
			Where("kindergarten_id = ? AND status = ? AND published_at >= ?", pc.KindergartenID, domain.NoticeStatusPublished, today),
			homeClassIDs).Count(&newNoticeCount)
	}
	// 待确认通知：与列表 pending=true 同口径（家庭级全量、按通知去重、不限今日），
	// 失败只降级角标为 0，不把首页打成 500。
	var pendingConfirmCount int64
	if counts, err := repo.NoticeFamilyCounts(ctx, pc.KindergartenID, homeClassIDs, pc.UserID); err != nil {
		log.L(ctx).Error("home pending confirm count failed", "user", pc.UserID, "err", err)
	} else {
		pendingConfirmCount = counts.Pending
	}
	pendingTasks, todayTask, err := todayTaskState(ctx, s.db, pc, now)
	if err != nil {
		// 不把整个首页打成 500：待办角标与今晚卡一起降级，但必须留下日志，
		// 否则「今天没有待办」和「查询失败」在页面上长得一模一样。
		log.L(ctx).Error("home pending tasks failed", "student", pc.CurrentStudent.ID, "err", err)
		pendingTasks = 0
		todayTask = nil
	}

	var leave domain.LeaveRequest
	leaveStatus := map[string]any(nil)
	if err := s.db.WithContext(ctx).Where("kindergarten_id = ? AND student_id = ? AND start_date < ? AND end_date >= ? AND status = ?", pc.KindergartenID, pc.CurrentStudent.ID, teacherPortalDay(now).AddDate(0, 0, 1), teacherPortalDay(now), domain.LeaveStatusApproved).First(&leave).Error; err == nil {
		leaveStatus = map[string]any{"id": leave.ID, "reason": leave.Reason, "status": leave.Status, "status_label": "已同意"}
	}

	return map[string]any{
		"date":            now.Format("2006-01-02"),
		"weekday":         []string{"星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"}[now.Weekday()],
		"current_student": map[string]any{"id": pc.CurrentStudent.ID, "name": pc.CurrentStudent.Name, "avatar": pc.CurrentStudent.Avatar, "class_name": cn, "class_id": pc.CurrentStudent.ClassID},
		"students":        studentsList,
		"today_summary": map[string]any{
			"attendance_conflict": attendance.Conflict, "attendance_status": attendanceStatus, "attendance_label": attendanceLabel, "arrive_time": arriveTime,
			"meal_rating": summary.MealRating, "meal_label": mealRatingLabel(int(summary.MealRating)),
			"nap_duration": summary.NapDuration, "sleep_quality": summary.SleepQuality,
			"sleep_label": sleepQualityLabel(int(summary.SleepQuality)),
			"mood_rating": summary.MoodRating, "mood_label": moodRatingLabel(int(summary.MoodRating)),
			"performance_tag":  summary.PerformanceTag,
			"new_growth_count": newGrowthCount, "new_notice_count": newNoticeCount,
			"pending_tasks": pendingTasks, "today_task": todayTask,
			"pending_confirm_count": pendingConfirmCount, "leave_status": leaveStatus,
		},
	}, nil
}

func mealRatingLabel(r int) string {
	switch r {
	case 3:
		return "很好"
	case 2:
		return "一般"
	case 1:
		return "较差"
	default:
		return ""
	}
}
func sleepQualityLabel(q int) string {
	switch q {
	case 3:
		return "很好"
	case 2:
		return "一般"
	case 1:
		return "较差"
	default:
		return ""
	}
}
func moodRatingLabel(m int) string {
	switch m {
	case 3:
		return "愉快"
	case 2:
		return "平稳"
	case 1:
		return "低落"
	default:
		return ""
	}
}

// ==================== Morning Health ====================

type ParentHealthRecord struct {
	CheckDate          string         `json:"check_date"`
	OverallStatus      int8           `json:"overall_status"`
	OverallStatusLabel string         `json:"overall_status_label"`
	Temperature        *float64       `json:"temperature"`
	AbnormalItems      []AbnormalItem `json:"abnormal_items"`
	Remark             string         `json:"remark"`
	IsIsolated         bool           `json:"is_isolated"`
}

// ListHealthRecords 返回某孩子最近 7 天已完成的晨检记录。
// 只看本人孩子；未绑定直接拒绝，不回退到第一个孩子。
func (s *ParentPortalService) ListHealthRecords(ctx context.Context, pc *ParentPortalContext, studentID uint64) ([]ParentHealthRecord, error) {
	if studentID == 0 {
		return nil, ErrParentInvalidParams
	}
	bound := false
	for _, st := range pc.Students {
		if st.ID == studentID {
			bound = true
			break
		}
	}
	if !bound {
		return nil, ErrParentForbidden
	}

	from := time.Now().AddDate(0, 0, -6).Format("2006-01-02")
	var rows []domain.MorningHealthCheck
	if err := s.db.WithContext(ctx).
		Where("kindergarten_id = ? AND student_id = ? AND check_status = ? AND date >= ? AND deleted_at IS NULL",
			pc.KindergartenID, studentID, domain.HealthCheckCompleted, from).
		Order("date DESC, id DESC").
		Find(&rows).Error; err != nil {
		return nil, err
	}

	records := make([]ParentHealthRecord, 0, len(rows))
	for i := range rows {
		row := &rows[i]
		records = append(records, ParentHealthRecord{
			CheckDate:          normalizeDate(row.Date),
			OverallStatus:      int8(row.OverallStatus),
			OverallStatusLabel: overallStatusLabel(row.OverallStatus),
			Temperature:        row.Temperature,
			AbnormalItems:      readableAbnormalItems(row),
			Remark:             row.Remark,
			IsIsolated:         row.IsIsolated,
		})
	}
	return records, nil
}

// ==================== Student Profile ====================

func (s *ParentPortalService) GetStudentProfile(ctx context.Context, pc *ParentPortalContext) (map[string]any, error) {
	if pc.CurrentStudent == nil || pc.KindergartenID == 0 || pc.CurrentStudent.KindergartenID != pc.KindergartenID {
		return nil, ErrParentInvalidParams
	}
	cn := ""
	if pc.Class != nil {
		cn = pc.Class.Name
	}

	// Calculate age
	age := ""
	if !pc.CurrentStudent.Birthday.IsZero() {
		now := time.Now()
		years := now.Year() - pc.CurrentStudent.Birthday.Year()
		if now.Month() < pc.CurrentStudent.Birthday.Month() || (now.Month() == pc.CurrentStudent.Birthday.Month() && now.Day() < pc.CurrentStudent.Birthday.Day()) {
			years--
		}
		if years > 0 {
			age = fmt.Sprintf("%d岁", years)
		}
	}

	// Get parents list
	parents := make([]map[string]any, 0)
	contactsStatus := "ok"
	sps, err := s.studentProfileParents(ctx, pc)
	var roster contactRoster
	_, dedicated := sessionFrom(ctx)
	var displays map[uint64]memberDisplay
	if err == nil && len(sps) > 0 {
		ids := make([]uint64, 0, len(sps))
		for _, sp := range sps {
			ids = append(ids, sp.UserID)
		}
		roster, err = loadPortalRoster(ctx, s.db, pc.KindergartenID, domain.ClientRoleParent, ids)
		if err == nil && familyDisplayScope(ctx, pc) {
			displays, err = loadDedicatedMemberDisplays(ctx, s.db, pc.KindergartenID, domain.ClientRoleParent, ids)
		}
	}
	if err != nil {
		log.L(ctx).Error("parent student profile: contacts query failed",
			"user_id", pc.UserID, "kindergarten_id", pc.KindergartenID, "student_id", pc.CurrentStudent.ID, "error", err)
		contactsStatus = "unavailable"
	} else {
		for _, sp := range sps {
			if dedicated {
				sp.User = familyDisplayUser(sp.UserID, displays[sp.UserID])
			}
			name := ""
			if sp.User != nil {
				name = sp.User.Nickname
			}
			p := map[string]any{
				"id": sp.ID, "name": name, "nickname": name,
				"relation": string(sp.Relation), "relation_label": RelationLabel(sp.Relation), "is_primary": sp.IsPrimary,
			}
			if sp.User != nil {
				p["avatar"] = sp.User.Avatar
				p["phone"] = roster.maskedForPortal(sp.User)
			} else {
				p["avatar"] = ""
				p["phone"] = ""
			}
			parents = append(parents, p)
		}
	}

	return map[string]any{
		"id": pc.CurrentStudent.ID, "name": pc.CurrentStudent.Name, "avatar": pc.CurrentStudent.Avatar,
		"gender": pc.CurrentStudent.Gender, "birthday": parentDateOnly(pc.CurrentStudent.Birthday), "age": age,
		"student_no": pc.CurrentStudent.StudentNo, "health_note": pc.CurrentStudent.HealthNote,
		"class_name": cn, "class_id": pc.CurrentStudent.ClassID,
		"address": pc.CurrentStudent.Address, "enroll_date": parentDateOnly(pc.CurrentStudent.EnrollDate),
		"parents": parents, "contacts_status": contactsStatus,
	}, nil
}

// parentDateOnly 输出 YYYY-MM-DD；零值返回空串，避免把 0001-01-01 当成真实日期下发给家长。
func parentDateOnly(t time.Time) string {
	if t.IsZero() {
		return ""
	}
	return t.Format("2006-01-02")
}

// ==================== Home / Announcements / Feeds ====================

// 园方公告没有班级字段。列表和私有封面签发都以当前园所、发布时间和明确的家长接收范围为准。
// target_roles 是历史文本列，缺失或非法内容不能扩成全园，也不能导致整页读取失败。
func publishedParentAnnouncements(db *gorm.DB, kg uint64) *gorm.DB {
	return db.Model(&domain.Announcement{}).
		Where("kindergarten_id = ? AND status = ? AND published_at <= ?", kg, domain.AnnouncementStatusPublished, db.NowFunc().UTC()).
		Where(`CASE WHEN JSON_VALID(target_roles)
			THEN JSON_TYPE(target_roles) = 'ARRAY' AND JSON_OVERLAPS(target_roles, JSON_ARRAY('parent'))
			ELSE FALSE END`)
}

func (s *ParentPortalService) ListAnnouncements(ctx context.Context, pc *ParentPortalContext, page, pageSize int) (map[string]any, error) {
	if pc == nil || pc.CurrentStudent == nil || len(pc.Students) == 0 {
		return map[string]any{"list": []any{}, "total": int64(0)}, nil
	}
	offset := (page - 1) * pageSize
	db := publishedParentAnnouncements(s.db.WithContext(ctx), pc.KindergartenID)
	var total int64
	if err := db.Count(&total).Error; err != nil {
		return nil, err
	}
	var rows []domain.Announcement
	if err := db.Order("is_top DESC, published_at DESC, id DESC").Offset(offset).Limit(pageSize).Find(&rows).Error; err != nil {
		return nil, err
	}
	list := make([]map[string]any, len(rows))
	for i, a := range rows {
		list[i] = map[string]any{
			"id": a.ID, "title": a.Title, "content": a.Content, "is_top": a.IsTop,
			"cover_url": a.CoverURL, "is_important": a.IsImportant,
			"published_at": a.PublishedAt.UTC().Format(time.RFC3339), "created_at": a.CreatedAt.UTC().Format(time.RFC3339),
		}
	}
	return map[string]any{"list": list, "total": total}, nil
}

func (s *ParentPortalService) ListHomeFeeds(ctx context.Context, pc *ParentPortalContext, page, pageSize int) (map[string]any, error) {
	if len(pc.Students) == 0 {
		return map[string]any{"list": []any{}, "total": int64(0), "page": page, "page_size": pageSize}, nil
	}
	// 成长记录只取「当前孩子」。没有当前孩子时不能退化成家庭合集，
	// 否则多孩家庭切到 B 仍会看到 A 班级的记录（列表串数据）。
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}

	repo, classIDs := s.noticeFamily(ctx, pc)

	type feedItem struct {
		Type      string    `json:"type"`
		CreatedAt time.Time `json:"created_at"`
		Data      map[string]any
	}
	var items []feedItem

	// 1) 通知（最近 3 条）——EXISTS 命中判定，一条通知只出一行（多孩合并）
	var notices []domain.Notice
	repo.FilterByTargetHit(s.db.WithContext(ctx).Model(&domain.Notice{}).
		Where("kindergarten_id = ? AND status = ?", pc.KindergartenID, domain.NoticeStatusPublished), classIDs).
		Order("published_at DESC").Limit(3).Find(&notices)
	noticeIDs := make([]uint64, len(notices))
	for i, n := range notices {
		noticeIDs[i] = n.ID
	}
	readStatus, err := s.notice.CheckReadStatus(ctx, pc.UserID, noticeIDs)
	if err != nil {
		// 读状态只影响未读点：降级为全部未读，但必须留日志。
		log.L(ctx).Error("home feeds notice read status failed", "user", pc.UserID, "err", err)
		readStatus = map[uint64]bool{}
	}
	// 作者与列表同源：批量取昵称/头像（feed 契约只消费 id/nickname/avatar）。
	creators, err := s.parentNoticeCreators(ctx, pc, notices)
	if err != nil {
		return nil, err
	}

	for _, n := range notices {
		ts := n.CreatedAt
		if n.PublishedAt != nil {
			ts = *n.PublishedAt
		}
		creator := map[string]any{"id": n.CreatorID, "nickname": "", "avatar": ""}
		if c, ok := creators[n.ID]; ok {
			creator["nickname"] = c["nickname"]
			creator["avatar"] = c["avatar"]
		}
		items = append(items, feedItem{
			Type: "notice", CreatedAt: ts,
			Data: map[string]any{
				"id":    n.ID,
				"title": n.Title,
				"notice": map[string]any{
					"id": n.ID, "title": n.Title,
					"content_preview": growthContentPreview(n.Content, 80),
					"creator":         creator,
					"is_read":         readStatus[n.ID],
				},
			},
		})
	}

	// 2) 成长记录（最近 3 条）。按当前孩子取数：多孩切换后动态流必须跟着切，
	// 否则切到 B 仍显示 A 班的记录。可见性规则（班级全班 + 发给本孩子的个体）不变。
	var logs []domain.GrowthDailyLog
	visWhere, visArgs := growthLogVisibilityWhere(pc.KindergartenID, nil, pc.CurrentStudent)
	preloadSharedUsers(ctx, s.db.WithContext(ctx), "Creator").Model(&domain.GrowthDailyLog{}).
		Where(visWhere, visArgs...).
		Order("date DESC, id DESC").Limit(3).Find(&logs)
	if err := familyGrowthCreators(ctx, s.db, pc, logs); err != nil {
		return nil, err
	}
	for _, l := range logs {
		creatorNick := ""
		if l.Creator != nil {
			creatorNick = l.Creator.Nickname
		}
		items = append(items, feedItem{
			Type: "growth", CreatedAt: l.CreatedAt,
			Data: map[string]any{
				"id": l.ID,
				"growth": map[string]any{
					"id":      l.ID,
					"content": l.Content,
					"creator": map[string]any{"nickname": creatorNick},
				},
			},
		})
	}

	// 3) 按时间倒序，取前 pageSize 条
	sort.Slice(items, func(i, j int) bool { return items[i].CreatedAt.After(items[j].CreatedAt) })
	total := int64(len(items))
	offset := (page - 1) * pageSize
	if offset >= len(items) {
		return map[string]any{"list": []any{}, "total": total, "page": page, "page_size": pageSize}, nil
	}
	end := offset + pageSize
	if end > len(items) {
		end = len(items)
	}
	pageItems := items[offset:end]

	list := make([]map[string]any, len(pageItems))
	for i, it := range pageItems {
		list[i] = map[string]any{
			"id":         it.Data["id"],
			"type":       it.Type,
			it.Type:      it.Data[it.Type],
			"created_at": it.CreatedAt.UTC().Format(time.RFC3339),
		}
	}
	return map[string]any{"list": list, "total": total, "page": page, "page_size": pageSize}, nil
}

// ==================== Class Info ====================

func (s *ParentPortalService) ClassInfo(ctx context.Context, pc *ParentPortalContext) (map[string]any, error) {
	if pc.Class == nil || pc.KindergartenID == 0 || pc.Class.KindergartenID != pc.KindergartenID {
		return nil, ErrParentInvalidParams
	}
	var studentCount int64
	if err := s.db.WithContext(ctx).Model(&domain.Student{}).
		Where("kindergarten_id = ? AND class_id = ? AND status = ?", pc.KindergartenID, pc.Class.ID, 1).
		Count(&studentCount).Error; err != nil {
		return nil, err
	}
	var cts []domain.ClassTeacher
	if err := s.db.WithContext(ctx).Preload("User").
		Where("class_id = ? AND status = ?", pc.Class.ID, 1).Find(&cts).Error; err != nil {
		return nil, err
	}
	ids := make([]uint64, 0, len(cts))
	for _, ct := range cts {
		ids = append(ids, ct.UserID)
	}
	roster, err := loadPortalRoster(ctx, s.db, pc.KindergartenID, domain.ClientRoleTeacher, ids)
	if err != nil {
		return nil, err
	}
	// A dedicated request must never fall back to users if the channel
	// changes while we are resolving this child's class.
	if _, dedicated := sessionFrom(ctx); dedicated && roster == nil {
		return nil, ErrAuthStorageUnavailable
	}
	var displays map[uint64]memberDisplay
	if roster != nil {
		displays, err = loadDedicatedMemberDisplays(ctx, s.db, pc.KindergartenID, domain.ClientRoleTeacher, ids)
		if err != nil {
			return nil, err
		}
	}
	// 主班→副班→生活→其余，同职务按 id；家长端不关心插入顺序。
	sort.Slice(cts, func(i, j int) bool {
		ri, rj := parentTeacherTitleRank(cts[i].Title), parentTeacherTitleRank(cts[j].Title)
		if ri != rj {
			return ri < rj
		}
		return cts[i].UserID < cts[j].UserID
	})
	// 必须是非 nil 空切片：空班要下发 [] 而不是 null。
	teachers := make([]map[string]any, 0, len(cts))
	for _, ct := range cts {
		t := map[string]any{
			"id": ct.UserID, "title": string(ct.Title), "title_label": titleLabel(ct.Title),
			"nickname": "", "avatar": "", "phone": "",
		}
		if ct.User != nil {
			if roster == nil {
				t["nickname"], t["avatar"] = ct.User.Nickname, ct.User.Avatar
			} else {
				display := displays[ct.UserID]
				t["nickname"], t["avatar"] = display.Name, display.Avatar
			}
			t["phone"] = roster.maskedForPortal(ct.User)
		}
		teachers = append(teachers, t)
	}
	return map[string]any{"id": pc.Class.ID, "name": pc.Class.Name, "grade": pc.Class.Grade, "academic_year": pc.Class.AcademicYear, "student_count": studentCount, "teachers": teachers}, nil
}

// parentTeacherTitleRank 是家长端老师展示顺序：主班 0、副班 1、生活 2、其余 3。
func parentTeacherTitleRank(title domain.TeacherTitle) int {
	switch title {
	case domain.TeacherTitleHead:
		return 0
	case domain.TeacherTitleAssistant:
		return 1
	case domain.TeacherTitleNursery:
		return 2
	default:
		return 3
	}
}

// ==================== Student Profile ====================

// 同一幼儿的监护人可以原样保留已核验的头像。请求上下文可能早于另一位
// 监护人的换图操作，必须在监护权限复核后锁定当前记录，再核对文件来源。
func retainStudentProfileAvatar(ctx context.Context, tx *gorm.DB, pc *ParentPortalContext, raw string) (bool, error) {
	if _, dedicated := sessionFrom(ctx); !dedicated {
		return false, nil
	}
	key, managed := mediaFrom(ctx).storage.ManagedKey(raw)
	if !managed {
		return false, nil
	}
	child, err := currentMediaChild(tx.Clauses(clause.Locking{Strength: "UPDATE"}),
		pc.KindergartenID, pc.UserID, pc.CurrentStudent.ID, pc.CurrentStudent.ClassID, false)
	if err != nil {
		return false, err
	}
	if key != child.Avatar {
		return false, nil
	}
	file, err := mediaByReference(ctx, tx.Clauses(clause.Locking{Strength: "SHARE"}),
		pc.KindergartenID, pc.UserID, "avatar", key, "", true)
	if err != nil || file.FileType != "image" {
		return false, ErrParentInvalidParams
	}
	return true, nil
}

func (s *ParentPortalService) UpdateStudentProfile(ctx context.Context, pc *ParentPortalContext, req map[string]any) (map[string]any, error) {
	if pc == nil || pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}
	updates := map[string]any{}
	avatar, hasAvatar := req["avatar"]
	rawAvatar, validAvatar := avatar.(string)
	if hasAvatar && (!validAvatar || len(rawAvatar) > 8192) {
		return nil, ErrParentInvalidParams
	}
	if v, ok := req["health_note"]; ok {
		str, isString := v.(string)
		if !isString || len([]rune(str)) > 500 {
			return nil, ErrParentInvalidParams
		}
		updates["health_note"] = str
	}
	if v, ok := req["address"]; ok {
		str, isString := v.(string)
		if !isString || len([]rune(str)) > 256 {
			return nil, ErrParentInvalidParams
		}
		updates["address"] = str
	}

	updated := *pc.CurrentStudent
	if len(updates) > 0 || hasAvatar {
		updates["updated_at"] = time.Now()
		if err := s.withParentMedia(ctx, pc, hasAvatar, func(tx *gorm.DB) error {
			if hasAvatar {
				retain, err := retainStudentProfileAvatar(ctx, tx, pc, rawAvatar)
				if err != nil {
					return err
				}
				if !retain {
					ref, err := imageReference(ctx, tx, pc.KindergartenID, pc.UserID, "avatar", rawAvatar)
					if err != nil || len([]rune(ref)) > 500 {
						return ErrParentInvalidParams
					}
					updates["avatar"] = ref
				}
			}
			return tx.Model(&domain.Student{}).Where("id=? AND kindergarten_id=?", pc.CurrentStudent.ID, pc.KindergartenID).Updates(updates).Error
		}); err != nil {
			return nil, err
		}
		if err := s.db.WithContext(ctx).
			Where("id = ? AND kindergarten_id = ?", pc.CurrentStudent.ID, pc.KindergartenID).
			First(&updated).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return nil, ErrParentForbidden
			}
			return nil, err
		}
	}

	return map[string]any{
		"id": updated.ID, "avatar": updated.Avatar, "health_note": updated.HealthNote,
		"updated_at": updated.UpdatedAt.UTC().Format(time.RFC3339),
	}, nil
}

// ListClassCalendar 查询当前学生所在班级的日历事件（家长可见视图）：
// 仅已发布、受众命中（本班 或 园级）；内部字段不外泄；变更要旨仅在提示窗口内下发。
func (s *ParentPortalService) ListClassCalendar(ctx context.Context, pc *ParentPortalContext, start, end string) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return map[string]any{"list": []any{}, "total": 0}, nil
	}
	enabled, err := loadTimetableEnabled(ctx, s.db, pc.KindergartenID)
	if err != nil {
		return nil, err
	}
	rows, err := s.calendar.FindParentEvents(ctx, pc.KindergartenID, pc.CurrentStudent.ClassID, start, end, enabled)
	if err != nil {
		return nil, err
	}
	meta, err := loadCalendarTypeMeta(ctx, s.db, pc.KindergartenID)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	list := make([]map[string]any, 0, len(rows))
	for i := range rows {
		list = append(list, parentCalendarEventMap(&rows[i], meta, now))
	}
	return map[string]any{"list": list, "total": len(list)}, nil
}

// GetDailyDesignation 只读查「今日接走人」指定，不产生任何副作用。
//
// 与 GetQRCode 的区别：GetQRCode 会按需建凭证（有副作用），
// 授权人列表页只需展示当前指定，不应因此生成凭证。
// 未指定时返回 designated=false、state=none（不是错误）；
// 已指定但授权已撤销/过期/删除时 designated 仍为 true、state=auth_invalid、valid=false。
func (s *ParentPortalService) GetDailyDesignation(ctx context.Context, pc *ParentPortalContext) (map[string]any, error) {
	if pc.CurrentStudent == nil {
		return nil, ErrParentInvalidParams
	}
	now := time.Now()
	desig, err := s.pickup.FindDailyDesignation(ctx, pc.CurrentStudent.ID, now)
	if err != nil {
		return nil, err
	}
	if desig == nil {
		return map[string]any{
			"student_id": pc.CurrentStudent.ID,
			"designated": false,
			"state":      "none",
			"valid":      false,
			"person":     nil,
		}, nil
	}
	person := map[string]any{
		"id":       desig.AuthorizationID,
		"name":     "",
		"relation": "",
		"avatar":   "",
	}
	valid := false
	if desig.Authorization != nil {
		person["name"] = desig.Authorization.Name
		person["relation"] = desig.Authorization.Relation
		person["avatar"] = desig.Authorization.Avatar
		valid = authorizationValid(desig.Authorization, now)
	}
	state := "auth_invalid"
	if valid {
		state = "active"
	}
	return map[string]any{
		"student_id":       pc.CurrentStudent.ID,
		"designated":       true,
		"state":            state,
		"valid":            valid,
		"authorization_id": desig.AuthorizationID,
		"person":           person,
	}, nil
}
