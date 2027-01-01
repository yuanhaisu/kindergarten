package repository

import (
	"context"

	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
)

type taskMessageRecipient struct {
	UserID    uint64
	StudentID uint64
}

// CreateSharedTaskMessages inserts a batch of new activity messages. All messages
// must share the task, kindergarten and title supplied by the caller. On error,
// the boolean reports whether the batch is safe to retry without the task lock.
func (r *MessageRepo) CreateSharedTaskMessages(ctx context.Context, kindergartenID, taskID uint64, title string, messages []domain.Message) (bool, error) {
	tx := r.db.WithContext(ctx).Begin()
	if tx.Error != nil {
		return true, tx.Error
	}
	rollback := func(err error) (bool, error) {
		return tx.Rollback().Error == nil, err
	}

	// A retry after an uncertain commit must wait for the previous transaction
	// before checking which messages are already present.
	var task struct{ ID uint64 }
	if err := tx.Unscoped().Model(&domain.ParentTask{}).Select("id").
		Where("id = ? AND kindergarten_id = ?", taskID, kindergartenID).
		Clauses(clause.Locking{Strength: "UPDATE"}).Take(&task).Error; err != nil {
		return rollback(err)
	}

	users := make([]uint64, 0, len(messages))
	pairs := make([][]any, 0, len(messages))
	for _, message := range messages {
		users = append(users, message.UserID)
		pairs = append(pairs, []any{message.UserID, message.StudentID})
	}
	var existing []taskMessageRecipient
	if err := tx.Model(&domain.Message{}).Select("user_id, student_id").
		Where("user_id IN ? AND (user_id, student_id) IN ?", users, pairs).
		Where("type = ? AND reference_id = ? AND title = ?", domain.MessageTypeTask, taskID, title).
		Where("context = ? AND kindergarten_id = ?", domain.MessageContextChild, kindergartenID).
		Find(&existing).Error; err != nil {
		return rollback(err)
	}

	seen := make(map[taskMessageRecipient]struct{}, len(existing))
	for _, recipient := range existing {
		seen[recipient] = struct{}{}
	}
	pending := make([]domain.Message, 0, len(messages))
	for _, message := range messages {
		recipient := taskMessageRecipient{UserID: message.UserID, StudentID: message.StudentID}
		if _, ok := seen[recipient]; ok {
			continue
		}
		seen[recipient] = struct{}{}
		pending = append(pending, message)
	}
	if len(pending) > 0 {
		if err := tx.Create(&pending).Error; err != nil {
			return rollback(err)
		}
	}
	return false, tx.Commit().Error
}
