package repository

import (
	"context"
	"time"

	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
)

type MessageRepo struct {
	db *gorm.DB
}

func NewMessageRepo(db *gorm.DB) *MessageRepo {
	return &MessageRepo{db: db}
}

func messageScopeQuery(db *gorm.DB, userID uint64, scope domain.MessageScope) *gorm.DB {
	return db.Where("user_id = ?", userID).
		Where("(context = ? AND kindergarten_id = ?) OR (context = ? AND kindergarten_id = ? AND student_id = ?)",
			domain.MessageContextGlobal, scope.KindergartenID,
			domain.MessageContextChild, scope.KindergartenID, scope.StudentID)
}

// Create 写入一条站内消息。
//
// 接送事件首次有了消息写入路径（此前全库无任何 Message 写入点，
// NotifyOnPickup 是死配置）。调用方须保证失败不回滚主业务——
// 通知是附带信息，不是安全关键动作的一部分。
func (r *MessageRepo) Create(ctx context.Context, msg *domain.Message) error {
	return r.db.WithContext(ctx).Create(msg).Error
}

// Exists 判断某用户是否已收到同一业务对象、同一文案、未被删除的某类消息。
// 用于幂等投递：晨检结论保存后若被重试、任务通知重放，不重复打扰家长。
//
// title 必须参与判定：reference_id 只在同一业务实体类型内唯一，而 `type=task`
// 同时承载「任务发布（reference_id=task_id）」与「老师回应（reference_id=response_id）」，
// 两张表的自增 id 会撞数。只按 (user_id, type, reference_id) 判重会把一条正常的
// 发布/回应通知误判成「已送达」。两类消息的标题前缀不同，加上 title 即可区分。
func (r *MessageRepo) Exists(ctx context.Context, userID uint64, msgType string, referenceID uint64, title string) (bool, error) {
	var n int64
	// Model(&Message{}) 自带软删过滤（BaseModel 有 DeletedAt），无需手写 deleted_at。
	err := r.db.WithContext(ctx).Model(&domain.Message{}).
		Where("user_id = ? AND type = ? AND reference_id = ? AND title = ?", userID, msgType, referenceID, title).
		Count(&n).Error
	return n > 0, err
}

func (r *MessageRepo) List(ctx context.Context, userID uint64, scope domain.MessageScope, msgType string, isRead *bool, page, pageSize int) ([]domain.Message, int64, error) {
	q := messageScopeQuery(r.db.WithContext(ctx), userID, scope)
	if msgType != "" {
		q = q.Where("type = ?", msgType)
	}
	if isRead != nil {
		q = q.Where("is_read = ?", *isRead)
	}

	var total int64
	if err := q.Model(&domain.Message{}).Count(&total).Error; err != nil {
		return nil, 0, err
	}

	var list []domain.Message
	err := q.Order("created_at DESC").Order("id DESC").
		Offset((page - 1) * pageSize).
		Limit(pageSize).
		Find(&list).Error
	return list, total, err
}

func (r *MessageRepo) FindByID(ctx context.Context, id, userID uint64, scope domain.MessageScope) (*domain.Message, error) {
	var m domain.Message
	err := messageScopeQuery(r.db.WithContext(ctx), userID, scope).
		Where("id = ?", id).First(&m).Error
	if err == gorm.ErrRecordNotFound {
		return nil, nil
	}
	return &m, err
}

func (r *MessageRepo) MarkRead(ctx context.Context, id, userID uint64, scope domain.MessageScope) error {
	now := time.Now()
	return messageScopeQuery(r.db.WithContext(ctx), userID, scope).
		Model(&domain.Message{}).
		Where("id = ? AND is_read = ?", id, false).
		Updates(map[string]any{"is_read": true, "read_at": now}).Error
}

type MarkAllReadCounts struct {
	Global int64
	Child  int64
}

func (r *MessageRepo) MarkAllRead(ctx context.Context, userID uint64, scope domain.MessageScope, msgType string, readScope domain.MessageReadScope) (MarkAllReadCounts, error) {
	var counts MarkAllReadCounts
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		contexts := []domain.MessageContext{domain.MessageContextGlobal, domain.MessageContextChild}
		if readScope == domain.MessageReadScopeGlobal {
			contexts = []domain.MessageContext{domain.MessageContextGlobal}
		} else if readScope == domain.MessageReadScopeChild {
			contexts = []domain.MessageContext{domain.MessageContextChild}
		}
		for _, messageContext := range contexts {
			q := tx.Model(&domain.Message{}).
				Where("user_id = ? AND context = ? AND kindergarten_id = ? AND is_read = ?",
					userID, messageContext, scope.KindergartenID, false)
			if messageContext == domain.MessageContextChild {
				q = q.Where("student_id = ?", scope.StudentID)
			}
			if msgType != "" {
				q = q.Where("type = ?", msgType)
			}
			result := q.Updates(map[string]any{"is_read": true, "read_at": time.Now()})
			if result.Error != nil {
				return result.Error
			}
			if messageContext == domain.MessageContextGlobal {
				counts.Global += result.RowsAffected
			} else {
				counts.Child += result.RowsAffected
			}
		}
		return nil
	})
	return counts, err
}

type UnreadCount struct {
	Context domain.MessageContext `json:"context"`
	Type    string                `json:"type"`
	Count   int64                 `json:"count"`
}

func (r *MessageRepo) UnreadCounts(ctx context.Context, userID uint64, scope domain.MessageScope) ([]UnreadCount, error) {
	var counts []UnreadCount
	err := messageScopeQuery(r.db.WithContext(ctx), userID, scope).
		Model(&domain.Message{}).
		Select("context, type, count(*) as count").
		Where("is_read = ?", false).
		Group("context, type").
		Scan(&counts).Error
	return counts, err
}
