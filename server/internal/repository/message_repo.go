package repository

import (
	"context"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
)

type MessageRepo struct {
	db       *gorm.DB
	guardian *MessageGuardianGrant
}

func NewMessageRepo(db *gorm.DB) *MessageRepo {
	return &MessageRepo{db: db}
}

func (r *MessageRepo) WithGuardian(grant MessageGuardianGrant) *MessageRepo {
	return &MessageRepo{db: r.db, guardian: &grant}
}

func (r *MessageRepo) messageScopeQuery(db *gorm.DB, userID uint64, scope domain.MessageScope) *gorm.DB {
	return r.scopedMessageQuery(db, userID, scope, false)
}

func (r *MessageRepo) scopedMessageQuery(db *gorm.DB, userID uint64, scope domain.MessageScope, useReadPlan bool) *gorm.DB {
	q := db.Where("user_id = ? AND kindergarten_id = ?", userID, scope.KindergartenID)
	if !scope.RequireChild {
		return q.Where("context = ?", domain.MessageContextGlobal)
	}
	// 在读写语句内复核，不能在解析完作用域到实际访问之间沿用已撤销的关系。
	eligible := messageGuardianQuery(db, scope.KindergartenID, scope.StudentID, userID, r.guardian).
		Select("1").Where(`BINARY nk.app_channel = 'dedicated' OR (s.status <> 3 AND EXISTS (
			SELECT 1 FROM user_roles ur WHERE ur.user_id = sp.user_id AND ur.kindergarten_id = s.kindergarten_id
			AND ur.role = 'parent' AND ur.deleted_at IS NULL))`)
	if useReadPlan {
		// 标量子查询只执行一次。无合格关系时返回 NULL，仍在本条 SQL 内拒绝访问。
		q = q.Where("(?) = 1", eligible.Limit(1))
		if q.Dialector.Name() == "mysql" {
			// 软删除索引的合并范围几乎覆盖全表。保留其他索引供优化器选择。
			selectClause := q.Statement.Clauses["SELECT"]
			selectClause.AfterNameExpression = clause.Expr{SQL: "/*+ NO_INDEX_MERGE(messages idx_messages_deleted_at) */"}
			q.Statement.Clauses["SELECT"] = selectClause
		}
	} else {
		q = q.Where("EXISTS (?)", eligible)
	}
	return q.
		Where("context = ? OR (context = ? AND student_id = ?)",
			domain.MessageContextGlobal, domain.MessageContextChild, scope.StudentID)
}

// Create 写入一条站内消息。
//
// 接送事件首次有了消息写入路径（此前全库无任何 Message 写入点，
// NotifyOnPickup 是死配置）。调用方须保证失败不回滚主业务——
// 通知是附带信息，不是安全关键动作的一部分。
func (r *MessageRepo) Create(ctx context.Context, msg *domain.Message) error {
	return r.db.WithContext(ctx).Create(msg).Error
}

// Exists 判断某用户是否已收到同一业务对象、同一文案、同一权威作用域且未被删除的消息。
// unknown 只属于迁移遗留，必须排除，否则旧 unknown 行会阻断新的可见消息。
func (r *MessageRepo) Exists(
	ctx context.Context,
	userID uint64,
	msgType string,
	referenceID uint64,
	title string,
	messageContext domain.MessageContext,
	kindergartenID, studentID uint64,
) (bool, error) {
	var n int64
	// Model(&Message{}) 自带软删过滤（BaseModel 有 DeletedAt），无需手写 deleted_at。
	err := r.db.WithContext(ctx).Model(&domain.Message{}).
		Where("user_id = ? AND type = ? AND reference_id = ? AND title = ?", userID, msgType, referenceID, title).
		Where("context <> ? AND context = ? AND kindergarten_id = ? AND student_id = ?",
			domain.MessageContextUnknown, messageContext, kindergartenID, studentID).
		Count(&n).Error
	return n > 0, err
}

func (r *MessageRepo) List(ctx context.Context, userID uint64, scope domain.MessageScope, msgType string, isRead *bool, page, pageSize int) ([]domain.Message, int64, error) {
	q := r.scopedMessageQuery(r.db.WithContext(ctx), userID, scope, true)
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
	err := r.messageScopeQuery(r.db.WithContext(ctx), userID, scope).
		Where("id = ?", id).First(&m).Error
	if err == gorm.ErrRecordNotFound {
		return nil, nil
	}
	return &m, err
}

func (r *MessageRepo) MarkRead(ctx context.Context, id, userID uint64, scope domain.MessageScope) error {
	now := time.Now()
	return r.messageScopeQuery(r.db.WithContext(ctx), userID, scope).
		Model(&domain.Message{}).
		Where("id = ? AND is_read = ?", id, false).
		Updates(map[string]any{"is_read": true, "read_at": now}).Error
}

// MarkNoticeReadByReferenceID 将某家长收到的一条通知的所有未读提醒标为已读。
// 只更新未读行，重复确认保留首次 read_at；调用方须在确认事务内传入同一个 tx。
func (r *MessageRepo) MarkNoticeReadByReferenceID(ctx context.Context, userID, noticeID uint64) error {
	if userID == 0 || noticeID == 0 {
		return nil
	}
	return r.db.WithContext(ctx).
		Model(&domain.Message{}).
		Where("user_id = ? AND type = ? AND reference_id = ? AND is_read = ?",
			userID, string(domain.MessageTypeNotice), noticeID, false).
		Updates(map[string]any{"is_read": true, "read_at": time.Now()}).Error
}

type MarkAllReadCounts struct {
	Global int64
	Child  int64
}

func (r *MessageRepo) MarkAllRead(ctx context.Context, userID uint64, scope domain.MessageScope, msgType string, readScope domain.MessageReadScope) (MarkAllReadCounts, error) {
	var counts MarkAllReadCounts
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		contexts := []domain.MessageContext{domain.MessageContextGlobal, domain.MessageContextChild}
		switch readScope {
		case domain.MessageReadScopeGlobal:
			contexts = []domain.MessageContext{domain.MessageContextGlobal}
		case domain.MessageReadScopeChild:
			contexts = []domain.MessageContext{domain.MessageContextChild}
		}
		for _, messageContext := range contexts {
			q := r.messageScopeQuery(tx.Model(&domain.Message{}), userID, scope).
				Where("context = ? AND is_read = ?", messageContext, false)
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
	err := r.scopedMessageQuery(r.db.WithContext(ctx), userID, scope, true).
		Model(&domain.Message{}).
		Select("context, type, count(*) as count").
		Where("is_read = ?", false).
		Group("context, type").
		Scan(&counts).Error
	return counts, err
}
