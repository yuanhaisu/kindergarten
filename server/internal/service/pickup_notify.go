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
	Grant          repository.MessageGuardianGrant `gorm:"embedded"`
	TaskClassID    uint64                          // 仅班级任务需要原班级。个体任务按原幼儿复核。
}

const guardianMessageColumns = "sp.user_id, sp.student_id, mg.id AS contact_id, mg.auth_version AS member_version"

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
		dedicated := messageContext == domain.MessageContextChild && rc.Grant.ContactID != 0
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
				if !dedicated {
					sent++
				}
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
		var err error
		delivered := true
		if dedicated {
			delivered, err = msgRepo.CreateGuardianMessage(ctx, msg, rc.Grant, rc.TaskClassID)
		} else {
			err = msgRepo.Create(ctx, msg)
		}
		if err != nil {
			slog.Default().Error("notify: insert message failed",
				"type", msgType, "user_id", rc.UserID, "error", err)
			failed++
			continue
		}
		if delivered {
			sent++
		}
	}
	return sent, failed
}

// parentMessageRecipients 按接送或晨检记录的原园所核对当前监护关系，转园不改投。
func parentMessageRecipients(ctx context.Context, db *gorm.DB, kindergartenID, studentID uint64, source domain.MessageContextSource) []messageRecipient {
	var recipients []messageRecipient
	if err := db.WithContext(ctx).Table("students AS s").
		Scopes(repository.EligibleMessageGuardians).
		Where("s.kindergarten_id = ? AND s.id = ? AND sp.user_id <> 0", kindergartenID, studentID).
		Select("DISTINCT " + guardianMessageColumns).Scan(&recipients).Error; err != nil {
		slog.Default().Error("notify: load parents failed",
			"kindergarten_id", kindergartenID, "student_id", studentID, "error", err)
		return nil
	}
	for i := range recipients {
		recipients[i].Context = domain.MessageContextChild
		recipients[i].KindergartenID = kindergartenID
		recipients[i].ContextSource = source
	}
	return recipients
}

// notifyStudentParents 向某学生的家长推送一条接送类站内消息。
// 返回写入成功的条数。
func notifyStudentParents(
	ctx context.Context,
	db *gorm.DB,
	msgRepo *repository.MessageRepo,
	kindergartenID, studentID uint64,
	title, content string,
	referenceID uint64,
) int {
	recipients := parentMessageRecipients(ctx, db, kindergartenID, studentID, domain.MessageContextSourcePickup)
	sent, _ := sendMessageToRecipients(ctx, msgRepo, recipients, domain.MessageTypePickup, title, content, referenceID, false)
	return sent
}
