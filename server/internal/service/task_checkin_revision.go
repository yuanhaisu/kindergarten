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

	actorIDs := make([]uint64, 0, len(rows))
	seen := make(map[uint64]struct{}, len(rows))
	for _, row := range rows {
		if _, ok := seen[row.ActorUserID]; ok {
			continue
		}
		seen[row.ActorUserID] = struct{}{}
		actorIDs = append(actorIDs, row.ActorUserID)
	}
	names, err := s.taskHistoryActorNames(ctx, s.db.WithContext(ctx), actorIDs)
	if err != nil {
		return TaskCheckInHistoryPage{}, err
	}
	return taskCheckInHistoryPage(rows, total, query, func(actorID uint64) string {
		if name := names[actorID]; name != "" {
			return name
		}
		return "家长"
	}), nil
}

// taskHistoryActorNames 一次解析历史操作者展示名，供分页历史与提交列表摘要共用。
func (s *TeacherPortalService) taskHistoryActorNames(ctx context.Context, db *gorm.DB, actorIDs []uint64) (map[uint64]string, error) {
	names := make(map[uint64]string, len(actorIDs))
	if len(actorIDs) == 0 {
		return names, nil
	}
	var users []domain.User
	if err := db.WithContext(ctx).Select("id", "nickname").Where("id IN ?", actorIDs).Find(&users).Error; err != nil {
		return nil, err
	}
	for _, user := range users {
		names[user.ID] = user.Nickname
	}
	return names, nil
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
