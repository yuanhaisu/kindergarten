package service

import (
	"context"
	"errors"
	"time"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

var (
	ErrMessageScope     = errors.New("MESSAGE_SCOPE_INVALID")
	ErrMessageReadScope = errors.New("MESSAGE_READ_SCOPE_INVALID")
	ErrMessageType      = errors.New("MESSAGE_TYPE_INVALID")
)

type MessageService struct {
	msgRepo *repository.MessageRepo
}

func NewMessageService(msgRepo *repository.MessageRepo) *MessageService {
	return &MessageService{msgRepo: msgRepo}
}

// 已解析作用域的在途请求仍须匹配原授权，不得借停用后重新核实的版本读取消息。
func (s *MessageService) messages(ctx context.Context) *repository.MessageRepo {
	if m, ok := sessionFrom(ctx); ok && m.proof.Role == domain.ClientRoleParent {
		return s.msgRepo.WithGuardian(repository.MessageGuardianGrant{
			ContactID: m.proof.ContactID, MemberVersion: m.proof.MemberVersion,
		})
	}
	return s.msgRepo
}

type MessageContextInfo struct {
	KindergartenID   uint64 `json:"kindergarten_id"`
	CurrentStudentID uint64 `json:"current_student_id"`
}

type MessageItem struct {
	ID             uint64                      `json:"id"`
	Type           string                      `json:"type"`
	Context        domain.MessageContext       `json:"context"`
	KindergartenID uint64                      `json:"kindergarten_id"`
	StudentID      uint64                      `json:"student_id"`
	ContextSource  domain.MessageContextSource `json:"context_source"`
	Title          string                      `json:"title"`
	Content        string                      `json:"content"`
	ReferenceID    uint64                      `json:"reference_id"`
	ActionPath     string                      `json:"action_path"`
	IsRead         bool                        `json:"is_read"`
	CreatedAt      time.Time                   `json:"created_at"`
	ReadAt         *time.Time                  `json:"read_at"`
}

func toMessageItem(m *domain.Message) MessageItem {
	messageContext := m.Context
	if messageContext == "" {
		messageContext = domain.MessageContextUnknown
	}
	contextSource := m.ContextSource
	if contextSource == "" {
		contextSource = domain.MessageContextSourceUnknown
	}
	return MessageItem{
		ID:             m.ID,
		Type:           m.Type,
		Context:        messageContext,
		KindergartenID: m.KindergartenID,
		StudentID:      m.StudentID,
		ContextSource:  contextSource,
		Title:          m.Title,
		Content:        m.Content,
		ReferenceID:    m.ReferenceID,
		ActionPath:     m.ActionPath,
		IsRead:         m.IsRead,
		CreatedAt:      m.CreatedAt,
		ReadAt:         m.ReadAt,
	}
}

func messageContextInfo(scope domain.MessageScope) MessageContextInfo {
	return MessageContextInfo{
		KindergartenID:   scope.KindergartenID,
		CurrentStudentID: scope.StudentID,
	}
}

func validateMessageScope(scope domain.MessageScope) error {
	if scope.KindergartenID == 0 || (scope.RequireChild && scope.StudentID == 0) {
		return ErrMessageScope
	}
	return nil
}

func validMessageType(msgType string) bool {
	switch domain.MessageType(msgType) {
	case domain.MessageTypeNotice, domain.MessageTypeLeave, domain.MessageTypePickup,
		domain.MessageTypeGrowth, domain.MessageTypeTask, domain.MessageTypeAlbum,
		domain.MessageTypeSystem:
		return true
	default:
		return false
	}
}

type MessageListResult struct {
	Context  MessageContextInfo `json:"context"`
	List     []MessageItem      `json:"list"`
	Total    int64              `json:"total"`
	Page     int                `json:"page"`
	PageSize int                `json:"page_size"`
}

func (s *MessageService) List(ctx context.Context, userID uint64, scope domain.MessageScope, msgType string, isRead *bool, page, pageSize int) (*MessageListResult, error) {
	if err := validateMessageScope(scope); err != nil {
		return nil, err
	}
	if userID == 0 {
		return nil, ErrMessageScope
	}
	if msgType != "" && !validMessageType(msgType) {
		return nil, ErrMessageType
	}
	if page < 1 {
		page = 1
	}
	if pageSize < 1 || pageSize > 100 {
		pageSize = 20
	}

	msgs, total, err := s.messages(ctx).List(ctx, userID, scope, msgType, isRead, page, pageSize)
	if err != nil {
		return nil, err
	}

	items := make([]MessageItem, 0, len(msgs))
	for _, m := range msgs {
		items = append(items, toMessageItem(&m))
	}
	return &MessageListResult{
		Context:  messageContextInfo(scope),
		List:     items,
		Total:    total,
		Page:     page,
		PageSize: pageSize,
	}, nil
}

func (s *MessageService) Get(ctx context.Context, msgID, userID uint64, scope domain.MessageScope) (*MessageItem, error) {
	if err := validateMessageScope(scope); err != nil {
		return nil, err
	}
	if userID == 0 {
		return nil, ErrMessageScope
	}
	if msgID == 0 {
		return nil, ErrMessageType
	}
	msg, err := s.messages(ctx).FindByID(ctx, msgID, userID, scope)
	if err != nil || msg == nil {
		return nil, err
	}
	item := toMessageItem(msg)
	return &item, nil
}

type UnreadCountResult struct {
	Context      MessageContextInfo `json:"context"`
	Total        int64              `json:"total"`
	GlobalUnread int64              `json:"global_unread"`
	ChildUnread  int64              `json:"child_unread"`
	ByType       map[string]int64   `json:"by_type"`
	GlobalByType map[string]int64   `json:"global_by_type"`
	ChildByType  map[string]int64   `json:"child_by_type"`
}

func (s *MessageService) UnreadCount(ctx context.Context, userID uint64, scope domain.MessageScope) (*UnreadCountResult, error) {
	if err := validateMessageScope(scope); err != nil {
		return nil, err
	}
	if userID == 0 {
		return nil, ErrMessageScope
	}
	counts, err := s.messages(ctx).UnreadCounts(ctx, userID, scope)
	if err != nil {
		return nil, err
	}

	allTypes := []string{"notice", "leave", "pickup", "growth", "album", "task", "system"}
	result := &UnreadCountResult{
		Context:      messageContextInfo(scope),
		ByType:       make(map[string]int64, len(allTypes)),
		GlobalByType: make(map[string]int64),
		ChildByType:  make(map[string]int64),
	}
	for _, t := range allTypes {
		result.ByType[t] = 0
	}

	for _, c := range counts {
		result.ByType[c.Type] += c.Count
		result.Total += c.Count
		switch c.Context {
		case domain.MessageContextGlobal:
			result.GlobalUnread += c.Count
			result.GlobalByType[c.Type] += c.Count
		case domain.MessageContextChild:
			result.ChildUnread += c.Count
			result.ChildByType[c.Type] += c.Count
		}
	}
	return result, nil
}

type MarkReadResult struct {
	ID     uint64     `json:"id"`
	IsRead bool       `json:"is_read"`
	ReadAt *time.Time `json:"read_at"`
}

func (s *MessageService) MarkRead(ctx context.Context, msgID, userID uint64, scope domain.MessageScope) (*MarkReadResult, error) {
	if err := validateMessageScope(scope); err != nil {
		return nil, err
	}
	if userID == 0 {
		return nil, ErrMessageScope
	}
	if msgID == 0 {
		return nil, ErrMessageType
	}
	// 条件写入可能因已读、撤权或删除而没有命中。复查同一范围，只返回实际落库的首次已读时间。
	messages := s.messages(ctx)
	if err := messages.MarkRead(ctx, msgID, userID, scope); err != nil {
		return nil, err
	}
	msg, err := messages.FindByID(ctx, msgID, userID, scope)
	if err != nil || msg == nil || !msg.IsRead {
		return nil, err
	}
	return &MarkReadResult{ID: msgID, IsRead: true, ReadAt: msg.ReadAt}, nil
}

type MarkAllReadResult struct {
	MarkedCount       int64              `json:"marked_count"`
	GlobalMarkedCount int64              `json:"global_marked_count"`
	ChildMarkedCount  int64              `json:"child_marked_count"`
	Context           MessageContextInfo `json:"context"`
}

func (s *MessageService) MarkAllRead(ctx context.Context, userID uint64, scope domain.MessageScope, msgType string, readScope domain.MessageReadScope) (*MarkAllReadResult, error) {
	if err := validateMessageScope(scope); err != nil {
		return nil, err
	}
	if userID == 0 {
		return nil, ErrMessageScope
	}
	if msgType != "" && !validMessageType(msgType) {
		return nil, ErrMessageType
	}
	if readScope == "" {
		readScope = domain.MessageReadScopeAll
	}
	switch readScope {
	case domain.MessageReadScopeAll, domain.MessageReadScopeGlobal:
	case domain.MessageReadScopeChild:
		if !scope.RequireChild {
			return nil, ErrMessageReadScope
		}
	default:
		return nil, ErrMessageReadScope
	}

	counts, err := s.messages(ctx).MarkAllRead(ctx, userID, scope, msgType, readScope)
	if err != nil {
		return nil, err
	}
	return &MarkAllReadResult{
		MarkedCount:       counts.Global + counts.Child,
		GlobalMarkedCount: counts.Global,
		ChildMarkedCount:  counts.Child,
		Context:           messageContextInfo(scope),
	}, nil
}
