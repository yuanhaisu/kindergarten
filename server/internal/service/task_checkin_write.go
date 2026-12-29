package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

var (
	ErrTaskCheckinVersionConflict = errors.New("TASK_CHECKIN_VERSION_CONFLICT")
	ErrTaskCheckinStateConflict   = errors.New("TASK_CHECKIN_STATE_CONFLICT")
	ErrTaskCheckinPeriodConflict  = errors.New("TASK_CHECKIN_PERIOD_CONFLICT")
	ErrTaskCheckinNotRecord       = errors.New("TASK_CHECKIN_NOT_RECORD")
)

// TaskCheckinWriteInput 是 C5 修改/重交共用请求。MediaFileID=nil 保留原媒体，
// 显式 0 清空，正数替换；Version 必须等于当前提交版本。
type TaskCheckinWriteInput struct {
	Content     string
	MediaFileID *uint64
	Version     uint64
}

func isC5RecordTask(t *domain.ParentTask) bool {
	return t != nil && t.RecognitionRitual == domain.TaskRitualSticker && !t.AllowPublic &&
		t.StarScope == domain.TaskStarScopeTask && t.StarGoal == 0
}

// c5RecordTaskPredicateSQL 与 isC5RecordTask、两端 JS 判别同口径：
// 旧行缺失/NULL 的 star_goal 按 0 处理，不能把记录型任务误判成 legacy。
const c5RecordTaskPredicateSQL = `(parent_tasks.recognition_ritual = 'sticker' AND parent_tasks.allow_public = 0
	AND parent_tasks.star_scope = 'task' AND COALESCE(parent_tasks.star_goal, 0) = 0)`

// lockC5TaskCheckin 复用家长写路径的定位与锁序，并额外要求任务对当前孩子可见。
// 跨孩子返回 403；跨园、转班后不可见与不存在返回 404。
func (s *ParentPortalService) lockC5TaskCheckin(
	ctx context.Context,
	tx *gorm.DB,
	pc *ParentPortalContext,
	checkinID uint64,
) (*domain.ParentTask, *domain.TaskCheckIn, error) {
	task, checkin, _, err := lockCheckinForParentWrite(ctx, tx, pc, checkinID, func(db *gorm.DB) *gorm.DB {
		return taskScopeQuery(db, pc)
	})
	if err != nil {
		return nil, nil, err
	}
	if !isC5RecordTask(task) {
		return nil, nil, ErrTaskCheckinNotRecord
	}
	return task, checkin, nil
}

func resolveC5TaskCheckinMedia(
	ctx context.Context,
	db *gorm.DB,
	pc *ParentPortalContext,
	current *domain.TaskCheckIn,
	requested *uint64,
) (uint64, string, error) {
	if requested == nil {
		if current.MediaFileID == 0 {
			if _, ok := sessionFrom(ctx); ok && current.MediaURL != "" {
				return 0, "", ErrParentInvalidParams
			}
			return 0, current.MediaURL, nil
		}
		// 省略媒体表示保留，但仍须防止 legacy 音频/已删除文件被带入 C5 当前版本。
		// 不再按 user_id 收窄：共同家长省略媒体时必须能保留原上传人的有效图片。
		var file domain.File
		err := db.WithContext(ctx).
			Where("id = ? AND biz_type = ? AND deleted_at IS NULL", current.MediaFileID, "task").
			First(&file).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return 0, "", ErrParentInvalidParams
		}
		if err != nil {
			return 0, "", err
		}
		if file.FileType != "image" {
			return 0, "", ErrParentInvalidParams
		}
		if !mediaFileAllowed(ctx, file, pc.KindergartenID, pc.UserID, "task", true) {
			return 0, "", ErrParentInvalidParams
		}
		if _, ok := sessionFrom(ctx); ok {
			key, valid := mediaFrom(ctx).storage.ManagedKey(current.MediaURL)
			if !valid || key != file.FileURL {
				return 0, "", ErrParentInvalidParams
			}
			return file.ID, file.FileURL, nil
		}
		return current.MediaFileID, current.MediaURL, nil
	}
	if *requested == 0 {
		return 0, "", nil
	}
	var file domain.File
	err := db.WithContext(ctx).
		Where("id = ? AND user_id = ? AND biz_type = ? AND deleted_at IS NULL", *requested, pc.UserID, "task").
		First(&file).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return 0, "", ErrParentInvalidParams
	}
	if err != nil {
		return 0, "", err
	}
	if file.FileType != "image" {
		return 0, "", ErrParentInvalidParams
	}
	if !mediaFileAllowed(ctx, file, pc.KindergartenID, pc.UserID, "task", false) {
		return 0, "", ErrParentInvalidParams
	}
	return file.ID, file.FileURL, nil
}

func validateC5TaskCheckinContent(content string, mediaFileID uint64) error {
	trimmed := strings.TrimSpace(content)
	if trimmed == "" && mediaFileID == 0 {
		return ErrParentInvalidParams
	}
	if utf8.RuneCountInString(content) > 200 {
		return ErrParentInvalidParams
	}
	return nil
}

func appendC5TaskCheckinRevision(
	ctx context.Context,
	tx *gorm.DB,
	revision *domain.TaskCheckInRevision,
) error {
	inserted, err := repository.AppendTaskCheckInRevision(ctx, tx, revision)
	if err != nil {
		return err
	}
	if !inserted {
		return fmt.Errorf("append task checkin revision: duplicate version %d", revision.Version)
	}
	return nil
}

func c5TaskCheckinWriteView(checkin *domain.TaskCheckIn, alreadyWithdrawn bool) map[string]any {
	var withdrawnAt any
	if checkin.WithdrawnAt != nil {
		withdrawnAt = checkin.WithdrawnAt.UTC().Format(time.RFC3339)
	}
	return map[string]any{
		"checkin_id":        checkin.ID,
		"task_id":           checkin.TaskID,
		"version":           checkin.Version,
		"content":           checkin.Content,
		"media_file_id":     checkin.MediaFileID,
		"media_url":         checkin.MediaURL,
		"withdrawn_at":      withdrawnAt,
		"already_withdrawn": alreadyWithdrawn,
	}
}

// UpdateTaskCheckin 修改当前孩子未撤回的记录型提交。旧回应在事务内快照到
// 新版本 revision，当前提交回到待回应；首次提交日期与媒体省略语义保持不变。
func (s *ParentPortalService) UpdateTaskCheckin(
	ctx context.Context,
	pc *ParentPortalContext,
	checkinID uint64,
	input TaskCheckinWriteInput,
) (map[string]any, error) {
	if input.Version == 0 {
		return nil, ErrParentInvalidParams
	}
	var out map[string]any
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockParentMedia(ctx, tx, pc); err != nil {
			return err
		}
		task, checkin, err := s.lockC5TaskCheckin(ctx, tx, pc, checkinID)
		if err != nil {
			return err
		}
		if checkin.Version != input.Version {
			return ErrTaskCheckinVersionConflict
		}
		if checkin.WithdrawnAt != nil {
			return ErrTaskCheckinStateConflict
		}
		if !taskIsActive(task, time.Now().In(shanghaiLoc())) {
			return ErrTaskCheckinStateConflict
		}
		mediaFileID, mediaURL, err := resolveC5TaskCheckinMedia(ctx, tx, pc, checkin, input.MediaFileID)
		if err != nil {
			return err
		}
		if err := validateC5TaskCheckinContent(input.Content, mediaFileID); err != nil {
			return err
		}
		responseSnapshot, supplementsSnapshot, err := captureTaskCheckInResponseSnapshot(ctx, tx, checkin)
		if err != nil {
			return err
		}
		nextVersion := checkin.Version + 1
		now := time.Now().In(shanghaiLoc()).Truncate(time.Millisecond)
		if err := appendC5TaskCheckinRevision(ctx, tx, &domain.TaskCheckInRevision{
			KindergartenID:      task.KindergartenID,
			TaskID:              task.ID,
			CheckInID:           checkin.ID,
			StudentID:           checkin.StudentID,
			Version:             nextVersion,
			Content:             input.Content,
			MediaFileID:         mediaFileID,
			MediaURL:            mediaURL,
			ResponseID:          checkin.ResponseID,
			ResponseSnapshot:    responseSnapshot,
			SupplementsSnapshot: supplementsSnapshot,
			EventType:           domain.TaskCheckInRevisionModified,
			ActorUserID:         pc.UserID,
			EventAt:             now,
		}); err != nil {
			return err
		}
		res := tx.Model(&domain.TaskCheckIn{}).
			Where("id = ? AND version = ? AND withdrawn_at IS NULL", checkin.ID, checkin.Version).
			Updates(map[string]any{
				"content": input.Content, "media_file_id": mediaFileID, "media_url": mediaURL,
				"response_id": 0, "version": nextVersion,
			})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return ErrTaskCheckinVersionConflict
		}
		checkin.Content = input.Content
		checkin.MediaFileID = mediaFileID
		checkin.MediaURL = mediaURL
		checkin.ResponseID = 0
		checkin.Version = nextVersion
		out = c5TaskCheckinWriteView(checkin, false)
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

// WithdrawTaskCheckin 撤回当前提交。已撤回且版本不高于当前版本时幂等返回，
// 即使任务已经结束；旧版本重试不能撤回重交后的新版本。
func (s *ParentPortalService) WithdrawTaskCheckin(
	ctx context.Context,
	pc *ParentPortalContext,
	checkinID, version uint64,
) (map[string]any, error) {
	if version == 0 {
		return nil, ErrParentInvalidParams
	}
	var out map[string]any
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockParentMedia(ctx, tx, pc); err != nil {
			return err
		}
		task, checkin, err := s.lockC5TaskCheckin(ctx, tx, pc, checkinID)
		if err != nil {
			return err
		}
		if checkin.WithdrawnAt != nil {
			if version > checkin.Version {
				return ErrTaskCheckinVersionConflict
			}
			out = c5TaskCheckinWriteView(checkin, true)
			return nil
		}
		if checkin.Version != version {
			return ErrTaskCheckinVersionConflict
		}
		if !taskIsActive(task, time.Now().In(shanghaiLoc())) {
			return ErrTaskCheckinStateConflict
		}
		responseSnapshot, supplementsSnapshot, err := captureTaskCheckInResponseSnapshot(ctx, tx, checkin)
		if err != nil {
			return err
		}
		nextVersion := checkin.Version + 1
		now := time.Now().In(shanghaiLoc()).Truncate(time.Millisecond)
		if err := appendC5TaskCheckinRevision(ctx, tx, &domain.TaskCheckInRevision{
			KindergartenID:      task.KindergartenID,
			TaskID:              task.ID,
			CheckInID:           checkin.ID,
			StudentID:           checkin.StudentID,
			Version:             nextVersion,
			Content:             checkin.Content,
			MediaFileID:         checkin.MediaFileID,
			MediaURL:            checkin.MediaURL,
			ResponseID:          checkin.ResponseID,
			ResponseSnapshot:    responseSnapshot,
			SupplementsSnapshot: supplementsSnapshot,
			EventType:           domain.TaskCheckInRevisionWithdrawn,
			ActorUserID:         pc.UserID,
			EventAt:             now,
		}); err != nil {
			return err
		}
		res := tx.Model(&domain.TaskCheckIn{}).
			Where("id = ? AND version = ? AND withdrawn_at IS NULL", checkin.ID, checkin.Version).
			Updates(map[string]any{
				"withdrawn_at": &now, "response_id": 0, "version": nextVersion,
			})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return ErrTaskCheckinVersionConflict
		}
		checkin.WithdrawnAt = &now
		checkin.ResponseID = 0
		checkin.Version = nextVersion
		out = c5TaskCheckinWriteView(checkin, false)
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

func c5TaskCheckinInCurrentPeriod(task *domain.ParentTask, checkin *domain.TaskCheckIn, now time.Time) bool {
	switch task.Frequency {
	case domain.TaskFrequencyDaily:
		_, periodEnd := taskPeriodRange(task, now)
		return taskDayOf(checkin.Date).Equal(taskDayOf(periodEnd))
	case domain.TaskFrequencyWeekly:
		periodStart, periodEnd := taskPeriodRange(task, now)
		day := taskDayOf(checkin.Date)
		return !day.Before(taskDayOf(periodStart)) && !day.After(taskDayOf(periodEnd))
	case domain.TaskFrequencyOnce:
		day := taskDayOf(checkin.Date)
		return !day.Before(taskDayOf(task.StartDate)) && !day.After(taskDayOf(now))
	default:
		return false
	}
}

// ResubmitTaskCheckin 只允许同一周期内重交已撤回提交，复用原行并保留首次日期。
func (s *ParentPortalService) ResubmitTaskCheckin(
	ctx context.Context,
	pc *ParentPortalContext,
	checkinID uint64,
	input TaskCheckinWriteInput,
) (map[string]any, error) {
	if input.Version == 0 {
		return nil, ErrParentInvalidParams
	}
	var out map[string]any
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockParentMedia(ctx, tx, pc); err != nil {
			return err
		}
		task, checkin, err := s.lockC5TaskCheckin(ctx, tx, pc, checkinID)
		if err != nil {
			return err
		}
		if checkin.Version != input.Version {
			return ErrTaskCheckinVersionConflict
		}
		if checkin.WithdrawnAt == nil {
			return ErrTaskCheckinStateConflict
		}
		now := time.Now().In(shanghaiLoc())
		if !taskIsActive(task, now) {
			return ErrTaskCheckinStateConflict
		}
		if !c5TaskCheckinInCurrentPeriod(task, checkin, now) {
			return ErrTaskCheckinPeriodConflict
		}
		mediaFileID, mediaURL, err := resolveC5TaskCheckinMedia(ctx, tx, pc, checkin, input.MediaFileID)
		if err != nil {
			return err
		}
		if err := validateC5TaskCheckinContent(input.Content, mediaFileID); err != nil {
			return err
		}
		nextVersion := checkin.Version + 1
		if err := appendC5TaskCheckinRevision(ctx, tx, &domain.TaskCheckInRevision{
			KindergartenID:      task.KindergartenID,
			TaskID:              task.ID,
			CheckInID:           checkin.ID,
			StudentID:           checkin.StudentID,
			Version:             nextVersion,
			Content:             input.Content,
			MediaFileID:         mediaFileID,
			MediaURL:            mediaURL,
			EventType:           domain.TaskCheckInRevisionResubmitted,
			ActorUserID:         pc.UserID,
			EventAt:             now.Truncate(time.Millisecond),
			SupplementsSnapshot: []domain.TaskResponseSnapshot{},
		}); err != nil {
			return err
		}
		res := tx.Model(&domain.TaskCheckIn{}).
			Where("id = ? AND version = ? AND withdrawn_at IS NOT NULL", checkin.ID, checkin.Version).
			Updates(map[string]any{
				"content": input.Content, "media_file_id": mediaFileID, "media_url": mediaURL,
				"withdrawn_at": nil, "response_id": 0, "version": nextVersion,
			})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return ErrTaskCheckinVersionConflict
		}
		checkin.Content = input.Content
		checkin.MediaFileID = mediaFileID
		checkin.MediaURL = mediaURL
		checkin.WithdrawnAt = nil
		checkin.ResponseID = 0
		checkin.Version = nextVersion
		out = c5TaskCheckinWriteView(checkin, false)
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
