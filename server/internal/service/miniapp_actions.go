package service

import (
	"context"
	"regexp"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
)

type PairAction struct {
	Revision       uint64 `json:"revision"`
	Reason         string `json:"reason"`
	Action         string `json:"action"`
	Role           string `json:"role"`
	ReleaseVersion string `json:"release_version"`
}

var privateText = regexp.MustCompile("(?i)([0-9]{11}|[A-Za-z0-9_+/=-]{24}|https?://|secret|access_token|password|bearer )")

func pairReason(reason string) bool { return pairText(reason, 160) && !privateText.MatchString(reason) }

func (r PairAction) valid() bool {
	if r.Revision == 0 || !pairReason(r.Reason) {
		return false
	}
	role := r.Role == domain.ClientRoleTeacher || r.Role == domain.ClientRoleParent
	switch r.Action {
	case "verify", "suspend", "resume":
		return role && r.ReleaseVersion == ""
	case "open", "close":
		return r.Role == "" && r.ReleaseVersion == ""
	case "release", "rollback":
		return role && issuance.ValidVersion(r.ReleaseVersion)
	}
	return false
}

// Apply never holds a database lock while waiting for WeChat. Both the
// registry revision and the exact local key are checked after acquiring it.
func (s *PairService) Apply(ctx context.Context, id uint64, r PairAction, operator string) (PairDetail, error) {
	r.Reason = strings.TrimSpace(r.Reason)
	if id == 0 || !r.valid() || !pairText(operator, 64) {
		return PairDetail{}, ErrPairInvalid
	}
	label := r.Action
	if r.Role != "" {
		label += "/" + r.Role
	}
	failed := func(err error) (PairDetail, error) {
		return PairDetail{}, s.fail(ctx, id, operator, label, r.Reason, r.Revision, err)
	}
	var key auth.WeChatTarget
	if r.Action == "verify" || r.Action == "resume" {
		state, err := s.load(ctx, id, true)
		if err != nil {
			return failed(err)
		}
		if state.Revision != r.Revision || state.app(r.Role) == nil {
			return failed(ErrPairConflict)
		}
		if s.keys == nil {
			return failed(ErrPairUnavailable)
		}
		key, err = s.keys.VerifyDedicated(ctx, state.app(r.Role).AppID, r.Role)
		if err != nil {
			return failed(ErrPairUnavailable)
		}
	}
	var result PairDetail
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if err := lockDedicatedGarden(tx, id); err != nil {
			return err
		}
		state, err := readState(tx, id)
		if err != nil {
			return err
		}
		if state.Revision != r.Revision || state.Revision == 0 {
			return ErrPairConflict
		}
		previousTeacher := state.teacher.AuthVersion
		if err = s.change(tx, &state, r, key); err != nil {
			return err
		}
		// A pending invitation issued under a retired application version
		// must not become usable after resume or rollback.
		if state.teacher.AuthVersion != previousTeacher {
			if err = expireGardenInvitations(tx, id); err != nil {
				return ErrPairUnavailable
			}
		}
		if err = s.savePair(tx, &state); err != nil {
			return err
		}
		fresh, err := readState(tx, id)
		if err != nil {
			return err
		}
		result = s.snapshot(fresh)
		if err := auditPair(tx, id, operator, label, r.Reason, "success", result.Revision); err != nil {
			return err
		}
		return s.confirmChange(fresh, r)
	})
	if err != nil {
		return failed(err)
	}
	return result, nil
}

func (s *PairService) confirmChange(p pairState, r PairAction) error {
	switch r.Action {
	case "suspend", "close":
		return nil // Emergency shutdown does not require access to key files.
	case "open":
		for _, role := range []string{domain.ClientRoleTeacher, domain.ClientRoleParent} {
			if _, err := s.live(p, role); err != nil {
				return err
			}
		}
		return s.compatible(p)
	default:
		a := p.app(r.Role)
		if !s.verified(a) {
			return ErrPairUnavailable
		}
		if r.Action == "release" || r.Action == "rollback" {
			if _, err := s.receipt(p, a); err != nil {
				return err
			}
			if p.peer(a).ReleaseVersion != "" {
				return s.compatible(p)
			}
		}
		return nil
	}
}

func (s *PairService) change(tx *gorm.DB, p *pairState, r PairAction, key auth.WeChatTarget) error {
	a := p.app(r.Role)
	switch r.Action {
	case "open":
		if p.BusinessOpen || p.teacher.Suspended || p.parent.Suspended || !s.verified(p.teacher) || !s.verified(p.parent) {
			return ErrPairConflict
		}
		if err := s.compatible(*p); err != nil {
			return err
		}
		p.BusinessOpen = true
	case "close":
		if !p.BusinessOpen {
			return ErrPairConflict
		}
		p.BusinessOpen = false
		p.teacher.AuthVersion++
		p.parent.AuthVersion++
	case "suspend":
		if a.Suspended {
			return ErrPairConflict
		}
		a.Suspended = true
		a.AuthVersion++
	case "verify", "resume":
		if r.Action == "resume" && !a.Suspended {
			return ErrPairConflict
		}
		if key.AppID != a.AppID || key.Role != a.Role || key.Version == 0 || len(key.Fingerprint) != 64 || !s.keys.DedicatedReady(key) {
			return ErrPairUnavailable
		}
		if a.CredentialVersion > key.Version || (a.CredentialVersion == key.Version && a.Fingerprint != key.Fingerprint) {
			return ErrPairConflict
		}
		if key.Version != a.CredentialVersion || r.Action == "resume" {
			a.AuthVersion++
		}
		now := time.Now().UTC().Truncate(time.Millisecond)
		a.CredentialVersion = key.Version
		a.Fingerprint = key.Fingerprint
		a.VerifiedAt = &now
		if r.Action == "resume" {
			if p.BusinessOpen {
				if _, err := s.receipt(*p, a); err != nil {
					return err
				}
			}
			a.Suspended = false
		}
		return tx.Table("miniapp_verifications").Clauses(clause.OnConflict{Columns: []clause.Column{{Name: "client_id"}}, DoUpdates: clause.AssignmentColumns([]string{"credential_version", "fingerprint"})}).
			Create(map[string]any{"client_id": a.ClientID, "credential_version": key.Version, "fingerprint": key.Fingerprint}).Error
	case "release", "rollback":
		return s.install(tx, *p, a, r)
	default:
		return ErrPairInvalid
	}
	return nil
}

func (s *PairService) install(tx *gorm.DB, p pairState, a *pairedApp, r PairAction) error {
	if a.Suspended || !s.verified(a) || a.ReleaseVersion == r.ReleaseVersion {
		return ErrPairConflict
	}
	next, err := s.catalog.Resolve(p.target(a), r.ReleaseVersion)
	if err != nil {
		return ErrPairConflict
	}
	if r.Action == "rollback" {
		if a.RollbackVersion == "" || a.RollbackVersion != r.ReleaseVersion {
			return ErrPairConflict
		}
		var count int64
		if err = tx.Table("miniapp_releases").Where("client_id=? AND release_version=? AND receipt_digest=? AND served", a.ClientID, r.ReleaseVersion, next.Digest()).Count(&count).Error; err != nil {
			return err
		}
		if count != 1 {
			return ErrPairConflict
		}
	} else {
		if a.ReleaseVersion != "" && p.peer(a).ReleaseVersion != "" {
			teacher, err := s.receipt(p, p.teacher)
			if err != nil {
				return err
			}
			parent, err := s.receipt(p, p.parent)
			if err != nil {
				return err
			}
			if s.catalog.CheckUpgrade(teacher, parent, next) != nil {
				return ErrPairConflict
			}
		}
		if err = tx.Table("miniapp_releases").Create(map[string]any{"client_id": a.ClientID, "release_version": next.ReleaseVersion, "receipt_digest": next.Digest(), "created_at": time.Now().UTC()}).Error; err != nil {
			return err
		}
	}
	// An unserved candidate is never a rollback target.
	if a.Served {
		a.RollbackVersion = a.ReleaseVersion
	}
	a.ReleaseVersion = next.ReleaseVersion
	a.BrandVersion = next.BrandVersion
	a.ReviewRef = next.ReviewRef
	a.BuildSHA256 = next.BuildSHA256
	a.ReceiptDigest = next.Digest()
	a.Served = r.Action == "rollback"
	a.AuthVersion++
	if p.peer(a).ReleaseVersion != "" {
		return s.compatible(p)
	}
	if p.BusinessOpen {
		return ErrPairConflict
	}
	return nil
}

func (s *PairService) savePair(tx *gorm.DB, p *pairState) error {
	res := tx.Model(&domain.MiniappPair{}).Where("kindergarten_id=? AND revision=?", p.KindergartenID, p.Revision).Updates(map[string]any{"business_open": p.BusinessOpen, "revision": p.Revision + 1})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected != 1 {
		return ErrPairConflict
	}
	for _, a := range []*pairedApp{p.teacher, p.parent} {
		status := domain.ClientStatusDisabled
		if p.BusinessOpen && !a.Suspended {
			status = domain.ClientStatusEnabled
			if !a.Served {
				mark := tx.Table("miniapp_releases").Where("client_id=? AND release_version=? AND receipt_digest=?", a.ClientID, a.ReleaseVersion, a.ReceiptDigest).Update("served", true)
				if mark.Error != nil {
					return mark.Error
				}
				if mark.RowsAffected != 1 {
					return ErrPairConflict
				}
			}
		}
		if err := tx.Model(&domain.Client{}).Where("id=? AND scope_id=? AND scope_kind=? AND role=? AND app_id=?", a.ClientID, p.KindergartenID, domain.ClientScopeKindergarten, a.Role, a.AppID).
			Updates(map[string]any{"release_version": a.ReleaseVersion, "status": status}).Error; err != nil {
			return err
		}
		if err := tx.Select("*").Omit("client_id", "kindergarten_id", "role", "name").Updates(&a.MiniappEndpoint).Error; err != nil {
			return err
		}
	}
	return nil
}
