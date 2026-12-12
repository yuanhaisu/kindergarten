package domain

import "time"

type MessageType string

const (
	MessageTypeNotice MessageType = "notice"
	MessageTypeLeave  MessageType = "leave"
	MessageTypePickup MessageType = "pickup"
	MessageTypeGrowth MessageType = "growth"
	MessageTypeTask   MessageType = "task"
	MessageTypeAlbum  MessageType = "album"
	MessageTypeSystem MessageType = "system"
)

// MessageContext 是消息的权威接收范围。unknown 不是 global，必须排除出孩子收件箱。
type MessageContext string

const (
	MessageContextGlobal  MessageContext = "global"
	MessageContextChild   MessageContext = "child"
	MessageContextUnknown MessageContext = "unknown"
)

// MessageContextSource 记录上下文的权威来源；旧消息无法可靠派生时为 unknown。
type MessageContextSource string

const (
	MessageContextSourceExplicit    MessageContextSource = "explicit"
	MessageContextSourcePickup      MessageContextSource = "pickup"
	MessageContextSourceHealthCheck MessageContextSource = "health_check"
	MessageContextSourceTask        MessageContextSource = "task"
	MessageContextSourceAlbum       MessageContextSource = "album"
	MessageContextSourceUnknown     MessageContextSource = "unknown"
)

// MessageScope 是当前令牌园所与当前孩子组成的读取作用域。
type MessageScope struct {
	KindergartenID uint64
	StudentID      uint64
	RequireChild   bool
}

// MessageReadScope 控制全部已读的作用域；all 始终只包含 global 与当前孩子。
type MessageReadScope string

const (
	MessageReadScopeAll    MessageReadScope = "all"
	MessageReadScopeGlobal MessageReadScope = "global"
	MessageReadScopeChild  MessageReadScope = "child"
)

// Message 站内消息
type Message struct {
	BaseModel
	UserID         uint64               `gorm:"index;not null;index:idx_messages_scope,priority:1" json:"-"`
	Type           string               `gorm:"size:32;index;not null" json:"type"`
	Context        MessageContext       `gorm:"size:16;not null;default:unknown;index:idx_messages_scope,priority:2" json:"context"`
	KindergartenID uint64               `gorm:"not null;default:0;index:idx_messages_scope,priority:3" json:"kindergarten_id"`
	StudentID      uint64               `gorm:"not null;default:0;index:idx_messages_scope,priority:4" json:"student_id"`
	ContextSource  MessageContextSource `gorm:"size:32;not null;default:unknown" json:"context_source"`
	Title          string               `gorm:"size:256;not null" json:"title"`
	Content        string               `gorm:"type:text" json:"content"`
	ReferenceID    uint64               `gorm:"default:0" json:"reference_id"`
	ActionPath     string               `gorm:"size:255" json:"action_path"`
	IsRead         bool                 `gorm:"default:false;index;index:idx_messages_scope,priority:5" json:"is_read"`
	ReadAt         *time.Time           `json:"read_at"`

	User *User `json:"-" gorm:"foreignKey:UserID"`
}

func (Message) TableName() string { return "messages" }

// WechatPushLog 微信推送记录
type WechatPushLog struct {
	BaseModel
	UserID     uint64     `json:"user_id" gorm:"not null;index"`
	TemplateID string     `json:"template_id" gorm:"size:100"`
	Content    string     `json:"content" gorm:"type:text"`
	Status     int8       `json:"status" gorm:"default:0;comment:0待发 1成功 -1失败"`
	ErrorMsg   string     `json:"error_msg" gorm:"size:500"`
	SentAt     *time.Time `json:"sent_at,omitempty"`
}

func (WechatPushLog) TableName() string { return "wechat_push_logs" }
