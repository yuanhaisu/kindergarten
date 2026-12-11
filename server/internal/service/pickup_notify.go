package service

import (
	"context"
	"log/slog"
	"strings"

	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

// 站内消息写入路径 —— 接送通知与晨检通知共用。
//
// 此前全库无任何 Message 写入点，NotifyOnPickup 是死配置；本文件是唯一的写入入口，
// 各业务必须走这里，不得各自再拼一条 INSERT，否则口径与失败处理会漂移。
//
// 铁律：通知是附带信息，**写失败只记日志，绝不回滚主业务**。

// messageRecipient 一条站内消息的收件人与跳转路径。
// ActionPath 为空表示该消息不带深链；非空时必须是内部 `/pages/` 路径。
type messageRecipient struct {
	UserID         uint64
	ActionPath     string
	Context        domain.MessageContext
	KindergartenID uint64
	StudentID      uint64
	ContextSource  domain.MessageContextSource
}

// isInternalActionPath 只放行小程序内部页面路径。
// 消息深链由服务端拼装，客户端按原样 navigateTo；放行外部路径等于给出跳网页的入口。
func isInternalActionPath(path string) bool {
	return strings.HasPrefix(path, "/pages/") && !strings.Contains(path, "://")
}

// sendMessageToRecipients 是站内消息唯一写入入口，允许每个收件人带自己的上下文与深链。
// 返回成功与失败条数，便于调用方在响应中暴露投递结果。
func sendMessageToRecipients(
	ctx context.Context,
	msgRepo *repository.MessageRepo,
	recipients []messageRecipient,
	msgType domain.MessageType,
	title, content string,
	referenceID uint64,
	dedupe bool,
) (sent, failed int) {
	if msgRepo == nil || len(recipients) == 0 {
		return 0, 0
	}
	for _, rc := range recipients {
		if rc.UserID == 0 {
			continue
		}
		messageContext := rc.Context
		if messageContext != domain.MessageContextGlobal && messageContext != domain.MessageContextChild {
			slog.Default().Error("notify: rejected invalid message context",
				"type", msgType, "user_id", rc.UserID, "context", messageContext,
				"kindergarten_id", rc.KindergartenID, "student_id", rc.StudentID)
			failed++
			continue
		}
		contextSource := rc.ContextSource
		if contextSource == "" {
			contextSource = domain.MessageContextSourceUnknown
		}
		if (messageContext == domain.MessageContextChild && (rc.KindergartenID == 0 || rc.StudentID == 0)) ||
			(messageContext == domain.MessageContextGlobal && (rc.KindergartenID == 0 || rc.StudentID != 0)) {
			slog.Default().Error("notify: rejected invalid message context",
				"type", msgType, "user_id", rc.UserID, "context", messageContext,
				"kindergarten_id", rc.KindergartenID, "student_id", rc.StudentID)
			failed++
			continue
		}
		if rc.ActionPath != "" && !isInternalActionPath(rc.ActionPath) {
			// 服务端拼装错误，不能把外部路径下发客户端。
			slog.Default().Error("notify: rejected non-internal action_path",
				"type", msgType, "user_id", rc.UserID, "action_path", rc.ActionPath)
			failed++
			continue
		}
		if dedupe {
			exists, err := msgRepo.Exists(ctx, rc.UserID, string(msgType), referenceID, title,
				messageContext, rc.KindergartenID, rc.StudentID)
			if err != nil {
				slog.Default().Error("notify: dedupe check failed",
					"user_id", rc.UserID, "error", err)
				failed++
				continue
			}
			if exists {
				sent++
				continue
			}
		}
		msg := &domain.Message{
			UserID:         rc.UserID,
			Type:           string(msgType),
			Context:        messageContext,
			KindergartenID: rc.KindergartenID,
			StudentID:      rc.StudentID,
			ContextSource:  contextSource,
			Title:          title,
			Content:        content,
			ReferenceID:    referenceID,
			ActionPath:     rc.ActionPath,
		}
		if err := msgRepo.Create(ctx, msg); err != nil {
			slog.Default().Error("notify: insert message failed",
				"type", msgType, "user_id", rc.UserID, "error", err)
			failed++
			continue
		}
		sent++
	}
	return sent, failed
}

// sendPickupMessage 向指定用户各写一条接送类站内消息。
// 返回真正写入成功的条数，便于调用方留痕（如一键通知的 notified 计数）。
func sendPickupMessage(
	ctx context.Context,
	msgRepo *repository.MessageRepo,
	userIDs []uint64,
	kindergartenID, studentID uint64,
	title, content string,
	referenceID uint64,
) int {
	recipients := make([]messageRecipient, 0, len(userIDs))
	for _, uid := range userIDs {
		recipients = append(recipients, messageRecipient{
			UserID:         uid,
			Context:        domain.MessageContextChild,
			KindergartenID: kindergartenID,
			StudentID:      studentID,
			ContextSource:  domain.MessageContextSourcePickup,
		})
	}
	sent, _ := sendMessageToRecipients(ctx, msgRepo, recipients, domain.MessageTypePickup, title, content, referenceID, false)
	return sent
}

// parentUserIDs 取某学生的全部家长用户 ID（经 StudentParent 关联）。
func parentUserIDs(ctx context.Context, db *gorm.DB, studentID uint64) []uint64 {
	var parents []domain.StudentParent
	if err := db.WithContext(ctx).
		Where("student_id = ?", studentID).Find(&parents).Error; err != nil {
		slog.Default().Error("pickup notify: load parents failed",
			"student_id", studentID, "error", err)
		return nil
	}
	ids := make([]uint64, 0, len(parents))
	for _, p := range parents {
		if p.UserID != 0 {
			ids = append(ids, p.UserID)
		}
	}
	return ids
}

// notifyStudentParents 向某学生的家长推送一条接送类站内消息。
// 返回写入成功的条数。
func notifyStudentParents(
	ctx context.Context,
	db *gorm.DB,
	msgRepo *repository.MessageRepo,
	studentID uint64,
	title, content string,
	referenceID uint64,
) int {
	var student domain.Student
	if err := db.WithContext(ctx).Select("id", "kindergarten_id").First(&student, studentID).Error; err != nil {
		slog.Default().Error("pickup notify: load student context failed",
			"student_id", studentID, "error", err)
		return 0
	}
	return sendPickupMessage(ctx, msgRepo, parentUserIDs(ctx, db, studentID), student.KindergartenID, studentID, title, content, referenceID)
}
