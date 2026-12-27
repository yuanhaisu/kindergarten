package service

import (
	"gorm.io/gorm"

	"kindergarten-server/internal/issuance"
)

// Keep the pre-change evidence until the final check inside the transaction.
// Looking only at the resulting pair would miss a withdrawn combination.
type checkedUpgrade struct {
	teacher, parent, candidate issuance.Receipt
	plan                       issuance.Upgrade
}

func (u checkedUpgrade) confirm(c issuance.Catalog) error {
	for _, original := range []issuance.Receipt{u.teacher, u.parent} {
		current, err := c.Resolve(original.Target, original.ReleaseVersion)
		if err != nil || current.Digest() != original.Digest() {
			return ErrPairConflict
		}
	}
	plan, err := c.ResolveUpgrade(u.teacher, u.parent, u.candidate)
	if err != nil || plan != u.plan {
		return ErrPairConflict
	}
	return nil
}

func (s *PairService) beginUpgrade(tx *gorm.DB, p *pairState, a *pairedApp, next issuance.Receipt) (string, error) {
	if a.PendingUpgradeDigest != "" {
		return "", ErrPairConflict
	}
	teacher, err := s.receipt(*p, p.teacher)
	if err != nil {
		return "", err
	}
	parent, err := s.receipt(*p, p.parent)
	if err != nil {
		return "", err
	}
	plan, err := s.catalog.ResolveUpgrade(teacher, parent, next)
	if err != nil {
		return "", ErrPairConflict
	}
	p.upgrade = &checkedUpgrade{teacher: teacher, parent: parent, candidate: next, plan: plan}
	peer := p.peer(a)
	first := teacher.BuildSHA256 == plan.TeacherBefore && parent.BuildSHA256 == plan.ParentBefore
	if first {
		if peer.PendingUpgradeDigest != "" {
			return "", ErrPairConflict
		}
		if plan.TeacherBefore != plan.TeacherAfter && plan.ParentBefore != plan.ParentAfter {
			return plan.Digest(), nil
		}
		return "", nil
	}
	// The first step's release owns the marker until its peer succeeds
	// or the operator explicitly rolls back that first step.
	if peer.PendingUpgradeDigest == "" || peer.PendingUpgradeDigest != plan.Digest() {
		return "", ErrPairConflict
	}
	return "", clearPendingUpgrade(tx, peer)
}

func clearPendingUpgrade(tx *gorm.DB, a *pairedApp) error {
	result := tx.Table("miniapp_releases").
		Where("client_id=? AND release_version=? AND receipt_digest=? AND pending_upgrade_digest=?", a.ClientID, a.ReleaseVersion, a.ReceiptDigest, a.PendingUpgradeDigest).
		Update("pending_upgrade_digest", "")
	if result.Error != nil {
		return result.Error
	}
	if result.RowsAffected != 1 {
		return ErrPairConflict
	}
	return nil
}
