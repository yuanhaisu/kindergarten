package service

import (
	"context"
	"errors"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

// patch is nil for new notices. Only the server may enter pending review.
func submitNotice(ctx context.Context, repo *repository.NoticeRepo, n *domain.Notice, patch map[string]any, save func(*repository.NoticeRepo) error) (domain.NoticeStatus, error) {
	status := n.Status
	if requested, ok := patch["status"].(domain.NoticeStatus); ok {
		status = requested
	}
	err := repo.Submission(ctx, n, func(tx *repository.NoticeRepo, app *repository.KindergartenAppSettingRepo) error {
		if n.ID != 0 && (n.Status == domain.NoticeStatusPending || n.Status == domain.NoticeStatusRevoked || (status == domain.NoticeStatusRevoked && n.Status != domain.NoticeStatusPublished)) {
			return errors.New("BAD_STATUS")
		}
		if status == domain.NoticeStatusRevoked && len(patch) != 1 {
			return errors.New("BAD_STATUS")
		}
		if status == domain.NoticeStatusScheduled || status == domain.NoticeStatusPublished {
			need, _, err := loadNeedAuditFlags(ctx, app, n.KindergartenID)
			if err != nil {
				return err
			}
			if need {
				if n.ID != 0 && n.Status == domain.NoticeStatusPublished {
					return errors.New("BAD_STATUS")
				}
				status = domain.NoticeStatusPending
				if patch == nil {
					n.Status = status
					n.PublishedAt = nil
				} else {
					patch["status"] = status
					patch["published_at"] = nil
				}
			}
		}
		if err := save(tx); err != nil {
			return err
		}
		if status != domain.NoticeStatusPending {
			return nil
		}
		return tx.SaveContentAudit(ctx, &domain.ContentAudit{KindergartenID: n.KindergartenID, TargetType: domain.AuditTargetNotice, TargetID: n.ID, SubmitterID: n.CreatorID, Status: domain.AuditStatusPending})
	})
	return status, err
}
