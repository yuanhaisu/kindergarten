package repository

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"kindergarten-server/internal/domain"
)

// NoticeGuard resolves the actor from the authenticated request at submission.
// During a retry it must use only the immutable actor and tenant of that attempt.
type NoticeGuard interface {
	NoticeAuthority(context.Context, *gorm.DB, *domain.Notice, NoticeAuthority) (NoticePermit, error)
}

// NoticePermit lives for one transaction. Persist only the stable proof.
// After the last database write, recheck release files that SQL cannot lock.
type NoticePermit struct {
	NoticeAuthority
	Recheck func() error
}

func (p NoticePermit) confirm() error {
	if p.Recheck == nil {
		return gorm.ErrInvalidTransaction
	}
	return p.Recheck()
}

type NoticeAuthority struct {
	ActorID uint64
	Origin  string
	Proof   string
}

var ErrNoticeAuthorityChanged = errors.New("NOTICE_AUTHORITY_CHANGED")

type noticeDispatch struct {
	ID              uint64
	KindergartenID  uint64
	NoticeID        uint64
	NoticeAuthority `gorm:"embedded"`
	State           string
	Reason          string
	CreatedAt       time.Time
	UpdatedAt       time.Time
}

func (noticeDispatch) TableName() string { return "miniapp_notice_dispatches" }

func NewScopedNoticeRepo(db *gorm.DB, guard NoticeGuard) *NoticeRepo {
	return &NoticeRepo{db: db, guard: guard}
}
func NewScopedAuditRepo(db *gorm.DB, guard NoticeGuard) *AuditRepo {
	return &AuditRepo{db: db, guard: guard}
}

// All paths take the garden lock first, as do suspension, rebind and revoke.
// Never take an unlocked consistent read first inside the same MySQL transaction.
func lockNoticeGarden(tx *gorm.DB, id uint64, guard NoticeGuard) (bool, error) {
	var kg domain.Kindergarten
	if id == 0 {
		return false, gorm.ErrInvalidData
	}
	if err := tx.Unscoped().Select("id", "app_channel").Clauses(clause.Locking{Strength: "UPDATE"}).First(&kg, id).Error; err != nil {
		return false, err
	}
	if kg.AppChannel == domain.AppChannelShared {
		return false, nil
	}
	if kg.AppChannel != domain.AppChannelDedicated || guard == nil {
		return false, ErrNoticeAuthorityChanged
	}
	return true, nil
}

func closeDispatch(tx *gorm.DB, n *domain.Notice, state, reason string) error {
	return tx.Model(&noticeDispatch{}).Where("active_notice_id=? AND kindergarten_id=?", n.ID, n.KindergartenID).
		Updates(map[string]any{"state": state, "reason": reason}).Error
}

func captureDispatch(ctx context.Context, tx *gorm.DB, guard NoticeGuard, n *domain.Notice) error {
	var current domain.Notice
	if err := tx.Where("kindergarten_id=? AND id=?", n.KindergartenID, n.ID).First(&current).Error; err != nil {
		return err
	}
	if err := closeDispatch(tx, n, "cancelled", "replaced"); err != nil {
		return err
	}
	if current.Status == domain.NoticeStatusDraft || current.Status == domain.NoticeStatusRevoked {
		return nil
	}
	a, err := guard.NoticeAuthority(ctx, tx, &current, NoticeAuthority{})
	if err != nil {
		return err
	}
	state := "queued"
	if current.Status == domain.NoticeStatusPublished {
		state = "published"
	}
	if err := tx.Create(&noticeDispatch{KindergartenID: n.KindergartenID, NoticeID: n.ID, NoticeAuthority: a.NoticeAuthority, State: state}).Error; err != nil {
		return err
	}
	return a.confirm()
}

// Revocation is a durable outcome. Errors reading the authority source are
// transient and must roll back both the notice and the dispatch for retry.
func checkDispatch(ctx context.Context, tx *gorm.DB, guard NoticeGuard, n *domain.Notice, publish bool) (*NoticePermit, error) {
	var d noticeDispatch
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("active_notice_id=? AND kindergarten_id=?", n.ID, n.KindergartenID).Take(&d).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		// An identical stale review may be retried by either review API.
		var previous int64
		if e := tx.Model(&noticeDispatch{}).Where("kindergarten_id=? AND notice_id=?", n.KindergartenID, n.ID).Count(&previous).Error; e != nil {
			return nil, e
		}
		if previous > 0 {
			return nil, nil
		}
		// Never reconstruct old queue authority using today's recipients.
		d = noticeDispatch{KindergartenID: n.KindergartenID, NoticeID: n.ID, State: "cancelled", Reason: "missing_authority", NoticeAuthority: NoticeAuthority{Origin: "unknown"}}
		return nil, tx.Create(&d).Error
	}
	if err != nil {
		return nil, err
	}
	a, err := guard.NoticeAuthority(ctx, tx, n, d.NoticeAuthority)
	if err != nil && !errors.Is(err, ErrNoticeAuthorityChanged) {
		return nil, err
	}
	if err != nil || a.NoticeAuthority != d.NoticeAuthority {
		return nil, closeDispatch(tx, n, "cancelled", "authority_changed")
	}
	if publish {
		if err := closeDispatch(tx, n, "published", ""); err != nil {
			return nil, err
		}
	}
	return &a, nil
}

func (r *NoticeRepo) PublishScheduledNotice(ctx context.Context, id uint64, now time.Time) (bool, error) {
	db := r.db.WithContext(ctx)
	var kg uint64
	if err := db.Model(&domain.Notice{}).Where("id=? AND status=? AND scheduled_at<=?", id, domain.NoticeStatusScheduled, now).Pluck("kindergarten_id", &kg).Error; err != nil {
		return false, err
	}
	if kg == 0 {
		return false, nil
	}
	published := false
	err := db.Transaction(func(tx *gorm.DB) error {
		dedicated, err := lockNoticeGarden(tx, kg, r.guard)
		if err != nil {
			return err
		}
		var n domain.Notice
		err = tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("kindergarten_id=? AND id=? AND status=? AND scheduled_at<=?", kg, id, domain.NoticeStatusScheduled, now).First(&n).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil
		}
		if err != nil {
			return err
		}
		var permit *NoticePermit
		if dedicated {
			permit, err = checkDispatch(ctx, tx, r.guard, &n, true)
			if err != nil {
				return err
			}
			if permit == nil {
				return tx.Model(&n).Updates(map[string]any{"status": domain.NoticeStatusDraft, "scheduled_at": nil, "published_at": nil}).Error
			}
		}
		res := tx.Model(&n).Where("kindergarten_id=? AND status=? AND scheduled_at<=?", kg, domain.NoticeStatusScheduled, now).Updates(map[string]any{"status": domain.NoticeStatusPublished, "published_at": now})
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected != 1 {
			return gorm.ErrInvalidTransaction
		}
		published = true
		if permit != nil {
			return permit.confirm()
		}
		return nil
	})
	return published && err == nil, err
}

func (r *NoticeRepo) SoftDeleteNotice(ctx context.Context, kg, id uint64) (int64, error) {
	var affected int64
	err := r.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		dedicated, err := lockNoticeGarden(tx, kg, r.guard)
		if err != nil {
			return err
		}
		res := tx.Where("kindergarten_id=? AND id=?", kg, id).Delete(&domain.Notice{})
		if res.Error != nil {
			return res.Error
		}
		affected = res.RowsAffected
		if affected != 0 && dedicated {
			return closeDispatch(tx, &domain.Notice{SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: id}}, KindergartenID: kg}, "cancelled", "deleted")
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	return affected, nil
}
