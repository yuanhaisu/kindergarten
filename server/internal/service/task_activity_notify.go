package service

import (
	"context"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/pkg/log"
)

const activityMessageBatchSize = 100

// sendActivityTaskMessages batches shared-garden publication. Dedicated garden
// recipients still use the per-guardian authorization checks at delivery time.
func sendActivityTaskMessages(
	ctx context.Context,
	msg *repository.MessageRepo,
	task *domain.ParentTask,
	recipients []messageRecipient,
	title, content string,
) (sent, failed int) {
	sendIndividually := func(batch []messageRecipient) (int, int) {
		return sendMessageToRecipients(ctx, msg, batch, domain.MessageTypeTask, title, content, task.ID, true)
	}
	if msg == nil || len(recipients) < 4 {
		return sendIndividually(recipients)
	}
	for _, recipient := range recipients {
		if recipient.Grant.ContactID != 0 || recipient.UserID == 0 || recipient.StudentID == 0 ||
			recipient.KindergartenID == 0 || recipient.KindergartenID != task.KindergartenID ||
			recipient.Context != domain.MessageContextChild || recipient.ContextSource != domain.MessageContextSourceTask ||
			!isInternalActionPath(recipient.ActionPath) {
			return sendIndividually(recipients)
		}
	}

	for start := 0; start < len(recipients); start += activityMessageBatchSize {
		batch := recipients[start:min(start+activityMessageBatchSize, len(recipients))]
		messages := make([]domain.Message, 0, len(batch))
		for _, recipient := range batch {
			messages = append(messages, domain.Message{
				UserID: recipient.UserID, StudentID: recipient.StudentID,
				KindergartenID: recipient.KindergartenID, Context: recipient.Context,
				ContextSource: recipient.ContextSource, Type: string(domain.MessageTypeTask),
				ReferenceID: task.ID, Title: title, Content: content, ActionPath: recipient.ActionPath,
			})
		}
		safeFallback, err := msg.CreateSharedTaskMessages(ctx, task.KindergartenID, task.ID, title, messages)
		if err != nil {
			log.L(ctx).Warn("activity task publish batch failed", "task", task.ID, "recipients", len(batch),
				"safe_fallback", safeFallback, "err", err)
		}
		if err != nil && !safeFallback && ctx.Err() == nil {
			// The original write may have committed. The retry must check for
			// duplicates under the same task lock.
			_, err = msg.CreateSharedTaskMessages(ctx, task.KindergartenID, task.ID, title, messages)
			if err != nil {
				log.L(ctx).Error("activity task publish batch retry failed", "task", task.ID, "recipients", len(batch), "err", err)
			}
		}
		switch {
		case err == nil:
			sent += len(batch)
		case safeFallback:
			n, f := sendIndividually(batch)
			sent += n
			failed += f
		default:
			failed += len(batch)
		}
	}
	return sent, failed
}
