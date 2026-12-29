package service

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/pkg/pagination"
)

// TaskCheckInHistoryItem 是家长/老师历史接口共用的只读形状。
// ActorUserID 仅保留在服务层供审计/权限判断，不对客户端暴露。
type TaskCheckInHistoryItem struct {
	ID                  uint64                        `json:"id"`
	CheckInID           uint64                        `json:"check_in_id"`
	Version             uint64                        `json:"version"`
	Content             string                        `json:"content"`
	MediaFileID         uint64                        `json:"media_file_id"`
	MediaURL            string                        `json:"media_url"`
	ResponseID          uint64                        `json:"response_id"`
	ResponseSnapshot    *domain.TaskResponseSnapshot  `json:"response_snapshot,omitempty"`
	SupplementsSnapshot []domain.TaskResponseSnapshot `json:"supplements_snapshot"`
	EventType           string                        `json:"event_type"`
	ActorUserID         uint64                        `json:"-"`
	ActorDisplayName    string                        `json:"actor"`
	EventAt             time.Time                     `json:"event_at"`
}

type TaskCheckInHistoryPage struct {
	Items    []TaskCheckInHistoryItem `json:"items"`
	Total    int64                    `json:"total"`
	Page     int                      `json:"page"`
	PageSize int                      `json:"page_size"`
}

// ListCheckinRevisionHistory 只读当前孩子的提交历史。任务可见性复用 taskScopeQuery，
// 提交本身再按当前孩子收窄；跨孩子返回 403，跨园、转班后不可见与软删统一返回 NotFound。
func (s *ParentPortalService) ListCheckinRevisionHistory(
	ctx context.Context,
	pc *ParentPortalContext,
	checkinID uint64,
	query pagination.Query,
) (TaskCheckInHistoryPage, error) {
	if pc.CurrentStudent == nil {
		return TaskCheckInHistoryPage{}, ErrParentInvalidParams
	}
	loc, err := locateCheckin(ctx, s.db.WithContext(ctx), checkinID)
	if err != nil {
		if errors.Is(err, errTaskNotFound) {
			return TaskCheckInHistoryPage{}, ErrParentNotFound
		}
		return TaskCheckInHistoryPage{}, err
	}
	if loc.KindergartenID != pc.KindergartenID {
		return TaskCheckInHistoryPage{}, ErrParentNotFound
	}
	if loc.StudentID != pc.CurrentStudent.ID {
		return TaskCheckInHistoryPage{}, ErrParentForbidden
	}
	var task domain.ParentTask
	if err := taskScopeQuery(s.db.WithContext(ctx), pc).Where("id = ?", loc.TaskID).First(&task).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return TaskCheckInHistoryPage{}, ErrParentNotFound
		}
		return TaskCheckInHistoryPage{}, err
	}
	rows, total, err := repository.NewTaskRepo(s.db).ListCheckInRevisions(ctx, repository.TaskCheckInRevisionFilter{
		KindergartenID: pc.KindergartenID,
		TaskID:         task.ID,
		CheckInID:      checkinID,
		StudentID:      pc.CurrentStudent.ID,
	}, query)
	if err != nil {
		return TaskCheckInHistoryPage{}, err
	}
	return taskCheckInHistoryPage(rows, total, query, func(actorID uint64) string {
		if actorID == pc.UserID {
			return "我"
		}
		return "另一位家长"
	}), nil
}

// ListCheckinRevisionHistory 只读当前老师班级下的提交历史；HTTP 403/404 映射由后续切片负责。
func (s *TeacherPortalService) ListCheckinRevisionHistory(
	ctx context.Context,
	tc *TeacherPortalContext,
	taskID, checkinID uint64,
	query pagination.Query,
) (TaskCheckInHistoryPage, error) {
	var task domain.ParentTask
	if err := s.db.WithContext(ctx).
		Where("id = ? AND kindergarten_id = ? AND class_id = ?", taskID, tc.KindergartenID, tc.ClassID).
		First(&task).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return TaskCheckInHistoryPage{}, ErrTeacherNotFound
		}
		return TaskCheckInHistoryPage{}, err
	}
	var checkin domain.TaskCheckIn
	if err := s.db.WithContext(ctx).
		Where("id = ? AND task_id = ?", checkinID, task.ID).First(&checkin).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return TaskCheckInHistoryPage{}, ErrTeacherNotFound
		}
		return TaskCheckInHistoryPage{}, err
	}
	rows, total, err := repository.NewTaskRepo(s.db).ListCheckInRevisions(ctx, repository.TaskCheckInRevisionFilter{
		KindergartenID: tc.KindergartenID,
		TaskID:         task.ID,
		CheckInID:      checkin.ID,
		StudentID:      checkin.StudentID,
	}, query)
	if err != nil {
		return TaskCheckInHistoryPage{}, err
	}

	names := make(guardianNames, len(rows))
	names.includeRevisions(rows)
	if err := names.loadTaskActors(ctx, s.db, tc); err != nil {
		return TaskCheckInHistoryPage{}, err
	}
	return taskCheckInHistoryPage(rows, total, query, names.forStudent(checkin.StudentID)), nil
}

// 同一操作者可以给多名幼儿提交。即使同页另一名幼儿仍有绑定，也不能
// 把那份授权用于已解绑的历史。摘要和分页详情共用相同的批量查询。
func (names guardianNames) includeRevisions(rows []domain.TaskCheckInRevision) {
	for _, r := range rows {
		names[guardianKey{r.StudentID, r.ActorUserID}] = ""
	}
}

func (names guardianNames) forStudent(student uint64) func(uint64) string {
	return func(user uint64) string {
		if name := names[guardianKey{student, user}]; name != "" {
			return name
		}
		return "家长"
	}
}

func (names guardianNames) loadTaskActors(ctx context.Context, db *gorm.DB, tc *TeacherPortalContext) error {
	if len(names) == 0 {
		return nil
	}
	if _, dedicated := sessionFrom(ctx); dedicated {
		return names.loadLocal(ctx, db, tc)
	}

	// 共享入口沿用账号昵称。
	ids := make([]uint64, 0, len(names))
	for k := range names {
		ids = append(ids, k.user)
	}
	var users []domain.User
	if err := db.WithContext(ctx).Select("id", "nickname").Where("id IN ?", ids).Find(&users).Error; err != nil {
		return err
	}
	byID := make(map[uint64]string, len(users))
	for _, user := range users {
		byID[user.ID] = user.Nickname
	}
	for k := range names {
		names[k] = byID[k.user]
	}
	return nil
}

// captureTaskCheckInResponseSnapshot 在修改/撤回移出当前主回应前调用。
// 必须用锁定当前读：调用方已先做普通定位读，RR 快照可能早于并发老师回应；
// 若仍用普通 SELECT，会拿到旧 response_id 却读不到刚提交的回应/补充。
// 补充关系只保留主回应之后的严格 id 边界，避免同毫秒旧版本补充在新回应下重复展开。
func captureTaskCheckInResponseSnapshot(
	ctx context.Context,
	db *gorm.DB,
	checkin *domain.TaskCheckIn,
) (*domain.TaskResponseSnapshot, []domain.TaskResponseSnapshot, error) {
	supplements := []domain.TaskResponseSnapshot{}
	if checkin.ResponseID == 0 {
		return nil, supplements, nil
	}
	var response domain.TaskResponse
	if err := db.WithContext(ctx).Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("id = ? AND deleted_at IS NULL", checkin.ResponseID).First(&response).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, supplements, nil
		}
		return nil, nil, err
	}
	if err := db.WithContext(ctx).Table("task_responses AS r").Clauses(clause.Locking{Strength: "UPDATE"}).
		Select("r.id, r.teacher_id, r.ritual, r.sticker_key, r.content, r.media_file_id, r.media_url, r.response_type, r.period_start, r.period_end, r.created_at").
		Joins("INNER JOIN task_response_supplements AS s ON s.response_id = r.id AND s.deleted_at IS NULL").
		Where("s.check_in_id = ? AND r.deleted_at IS NULL AND r.id > ?", checkin.ID, response.ID).
		Order("r.created_at ASC, r.id ASC").Scan(&supplements).Error; err != nil {
		return nil, nil, err
	}
	snapshot := taskResponseSnapshot(&response)
	return &snapshot, supplements, nil
}

func taskResponseSnapshot(response *domain.TaskResponse) domain.TaskResponseSnapshot {
	return domain.TaskResponseSnapshot{
		ID:           response.ID,
		TeacherID:    response.TeacherID,
		Ritual:       response.Ritual,
		StickerKey:   response.StickerKey,
		Content:      response.Content,
		MediaFileID:  response.MediaFileID,
		MediaURL:     response.MediaURL,
		ResponseType: response.ResponseType,
		PeriodStart:  response.PeriodStart,
		PeriodEnd:    response.PeriodEnd,
		CreatedAt:    response.CreatedAt,
	}
}

func taskCheckInHistoryPage(
	rows []domain.TaskCheckInRevision,
	total int64,
	query pagination.Query,
	actorDisplay func(uint64) string,
) TaskCheckInHistoryPage {
	query.Normalize()
	items := make([]TaskCheckInHistoryItem, 0, len(rows))
	for _, row := range rows {
		supplements := row.SupplementsSnapshot
		if supplements == nil {
			supplements = []domain.TaskResponseSnapshot{}
		}
		items = append(items, TaskCheckInHistoryItem{
			ID:                  row.ID,
			CheckInID:           row.CheckInID,
			Version:             row.Version,
			Content:             row.Content,
			MediaFileID:         row.MediaFileID,
			MediaURL:            row.MediaURL,
			ResponseID:          row.ResponseID,
			ResponseSnapshot:    row.ResponseSnapshot,
			SupplementsSnapshot: supplements,
			EventType:           row.EventType,
			ActorUserID:         row.ActorUserID,
			ActorDisplayName:    actorDisplay(row.ActorUserID),
			EventAt:             row.EventAt,
		})
	}
	return TaskCheckInHistoryPage{Items: items, Total: total, Page: query.Page, PageSize: query.PageSize}
}
