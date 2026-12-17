package repository

import (
	"context"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"kindergarten-server/internal/domain"
)

func (r *NoticeRepo) Submission(ctx context.Context, n *domain.Notice, fn func(*NoticeRepo, *KindergartenAppSettingRepo) error) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if n.ID != 0 {
			var current domain.Notice
			if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("kindergarten_id = ? AND id = ?", n.KindergartenID, n.ID).First(&current).Error; err != nil {
				return err
			}
			if current.Status != n.Status || !current.UpdatedAt.Equal(n.UpdatedAt) {
				return gorm.ErrInvalidTransaction
			}
		}
		return fn(NewNoticeRepo(tx), NewKindergartenAppSettingRepo(tx))
	})
}

func approvedNoticeState(scheduled *time.Time, now time.Time) (domain.NoticeStatus, *time.Time) {
	if scheduled != nil && scheduled.After(now) {
		return domain.NoticeStatusScheduled, nil
	}
	return domain.NoticeStatusPublished, &now
}

// Both review endpoints lock the notice before the audit and commit together.
func (r *AuditRepo) DecideNotice(ctx context.Context, decision *domain.ContentAudit) error {
	return r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var n domain.Notice
		if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("kindergarten_id = ? AND id = ? AND status = ?", decision.KindergartenID, decision.TargetID, domain.NoticeStatusPending).First(&n).Error; err != nil {
			return err
		}
		q := tx.Model(&domain.ContentAudit{}).Where("kindergarten_id = ? AND target_type = ? AND target_id = ? AND status = ?", n.KindergartenID, domain.AuditTargetNotice, n.ID, domain.AuditStatusPending)
		if decision.ID != 0 {
			q = q.Where("id = ?", decision.ID)
		}
		res := q.Updates(map[string]any{"status": decision.Status, "reviewer_id": decision.ReviewerID, "reviewed_at": decision.ReviewedAt, "reject_reason": decision.RejectReason})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return gorm.ErrRecordNotFound
		}
		patch := map[string]any{"status": domain.NoticeStatusDraft, "scheduled_at": nil, "published_at": nil}
		if decision.Status == domain.AuditStatusApproved {
			patch["status"], patch["published_at"] = approvedNoticeState(n.ScheduledAt, *decision.ReviewedAt)
			delete(patch, "scheduled_at")
		}
		return tx.Model(&n).Updates(patch).Error
	})
}

func (r *NoticeRepo) DecideNotice(ctx context.Context, decision *domain.ContentAudit) error {
	return NewAuditRepo(r.db).DecideNotice(ctx, decision)
}

func (r *NoticeRepo) AppSettings() *KindergartenAppSettingRepo {
	return NewKindergartenAppSettingRepo(r.db)
}
