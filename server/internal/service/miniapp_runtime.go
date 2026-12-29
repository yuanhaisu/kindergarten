package service

import (
	"context"
	"errors"

	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
)

// DedicatedVerifier obtains a fresh external proof only on explicit operator
// verification. Ordinary authorization only compares the local verified snapshot.
type DedicatedVerifier interface {
	VerifyDedicated(context.Context, string, string) (auth.WeChatTarget, error)
	DedicatedReady(auth.WeChatTarget) bool
}

func (s *PairService) WithDelivery(keys DedicatedVerifier, catalog issuance.Catalog) *PairService {
	clone := *s
	clone.keys = keys
	clone.catalog = catalog
	return &clone
}

// CanProvisionDedicated requires the server-side delivery adapters. A new
// tenant has no credentials yet. Per-app proof is mandatory before opening.
func (s *PairService) CanProvisionDedicated() bool {
	return s != nil && s.db != nil && s.keys != nil && s.catalog.Directory != "" &&
		(s.catalog.Environment == "staging" || s.catalog.Environment == "production")
}

type LiveMiniapp struct {
	KindergartenID uint64
	Target         auth.WeChatTarget
	AuthVersion    uint64
	ReleaseVersion string
}

type pairedApp struct {
	domain.MiniappEndpoint
	AppID                string
	ReleaseVersion       string
	Status               string
	Fingerprint          string `json:"-"`
	ReceiptDigest        string `json:"-"`
	PendingUpgradeDigest string `json:"-"`
	Served               bool
}

type pairState struct {
	domain.MiniappPair
	teacher, parent *pairedApp
	upgrade         *checkedUpgrade
}

func (p pairState) app(role string) *pairedApp {
	switch role {
	case domain.ClientRoleTeacher:
		return p.teacher
	case domain.ClientRoleParent:
		return p.parent
	default:
		return nil
	}
}
func (p pairState) peer(a *pairedApp) *pairedApp {
	if a == p.teacher {
		return p.parent
	}
	return p.teacher
}
func (p pairState) target(a *pairedApp) issuance.Target {
	return issuance.Target{KindergartenID: p.KindergartenID, AppID: a.AppID, Role: a.Role, Name: a.Name, PeerID: p.peer(a).AppID}
}

func (a *pairedApp) credential() auth.WeChatTarget {
	return auth.WeChatTarget{AppID: a.AppID, Role: a.Role, Version: a.CredentialVersion, Fingerprint: a.Fingerprint}
}
func (s *PairService) verified(a *pairedApp) bool {
	return a != nil && a.VerifiedAt != nil && a.CredentialVersion != 0 && len(a.Fingerprint) == 64 && s.keys != nil && s.keys.DedicatedReady(a.credential())
}
func (s *PairService) receipt(p pairState, a *pairedApp) (issuance.Receipt, error) {
	if a == nil {
		return issuance.Receipt{}, ErrPairConflict
	}
	return s.resolveReceipt(p.target(a), a)
}
func (s *PairService) resolveReceipt(target issuance.Target, a *pairedApp) (issuance.Receipt, error) {
	if a.ReleaseVersion == "" || a.ReceiptDigest == "" {
		return issuance.Receipt{}, ErrPairConflict
	}
	r, err := s.catalog.Resolve(target, a.ReleaseVersion)
	if err != nil || r.Digest() != a.ReceiptDigest || a.BuildSHA256 != r.BuildSHA256 || a.BrandVersion != r.BrandVersion || a.ReviewRef != r.ReviewRef {
		return issuance.Receipt{}, ErrPairUnavailable
	}
	return r, nil
}
func (s *PairService) snapshot(p pairState) PairDetail {
	view := func(a *pairedApp) *AppDetail {
		if a == nil {
			return nil
		}
		return &AppDetail{AppRegistration: AppRegistration{AppID: a.AppID, Name: a.Name},
			VerifiedAt: a.VerifiedAt, Verified: s.verified(a), ReviewRef: a.ReviewRef, ReleaseVersion: a.ReleaseVersion,
			BrandVersion: a.BrandVersion, BuildSHA256: a.BuildSHA256, Suspended: a.Suspended, RollbackVersion: a.RollbackVersion}
	}
	return PairDetail{Revision: p.Revision, BusinessOpen: p.BusinessOpen, Teacher: view(p.teacher), Parent: view(p.parent)}
}

// readState uses one transaction snapshot. Callers doing writes must first
// acquire the garden row in the same lock order as platform changes.
func readState(tx *gorm.DB, id uint64) (pairState, error) {
	var p pairState
	err := tx.Where("kindergarten_id=?", id).First(&p.MiniappPair).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return pairState{}, nil
	}
	if err != nil {
		return pairState{}, ErrPairUnavailable
	}
	var rows []pairedApp
	err = tx.Table("miniapp_endpoints AS e").
		Joins("JOIN clients AS c ON c.id=e.client_id AND c.scope_id=e.kindergarten_id AND c.role=e.role AND c.scope_kind=? AND c.deleted_at IS NULL", domain.ClientScopeKindergarten).
		Joins("LEFT JOIN miniapp_verifications AS v ON v.client_id=e.client_id AND v.credential_version=e.credential_version").
		Joins("LEFT JOIN miniapp_releases AS r ON r.client_id=e.client_id AND BINARY r.release_version=BINARY c.release_version").
		Where("e.kindergarten_id=?", id).
		Select("e.*,c.app_id,c.release_version,c.status,v.fingerprint,r.receipt_digest,r.pending_upgrade_digest,r.served").Scan(&rows).Error
	if err != nil || len(rows) != 2 || p.Revision == 0 {
		return pairState{}, ErrPairUnavailable
	}
	for i := range rows {
		a := &rows[i]
		if !appIDPattern.MatchString(a.AppID) || a.AuthVersion == 0 || !validPairName(a.Name) {
			return pairState{}, ErrPairUnavailable
		}
		switch a.Role {
		case domain.ClientRoleTeacher:
			p.teacher = a
		case domain.ClientRoleParent:
			p.parent = a
		}
	}
	if p.teacher == nil || p.parent == nil {
		return pairState{}, ErrPairUnavailable
	}
	return p, nil
}

func (s *PairService) load(ctx context.Context, id uint64, active bool) (pairState, error) {
	if s == nil || s.db == nil || id == 0 {
		return pairState{}, ErrPairForbidden
	}
	var state pairState
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var kg domain.Kindergarten
		err := tx.Select("id", "app_channel", "status").First(&kg, id).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			if active {
				return ErrPairForbidden
			}
			return ErrPairNotFound
		}
		if err != nil {
			return ErrPairUnavailable
		}
		if kg.AppChannel != domain.AppChannelDedicated || (active && kg.Status != domain.KindergartenStatusActive) {
			return ErrPairForbidden
		}
		state, err = readState(tx, id)
		return err
	})
	if err != nil && !errors.Is(err, ErrPairForbidden) && !errors.Is(err, ErrPairNotFound) {
		return pairState{}, ErrPairUnavailable
	}
	return state, err
}
func (s *PairService) live(p pairState, role string) (LiveMiniapp, error) {
	a := p.app(role)
	if !p.BusinessOpen || a == nil || a.Status != domain.ClientStatusEnabled || a.Suspended || !a.Served {
		return LiveMiniapp{}, ErrPairForbidden
	}
	if !s.verified(a) {
		return LiveMiniapp{}, ErrPairUnavailable
	}
	if _, err := s.receipt(p, a); err != nil {
		return LiveMiniapp{}, err
	}
	return LiveMiniapp{KindergartenID: p.KindergartenID, Target: a.credential(), AuthVersion: a.AuthVersion, ReleaseVersion: a.ReleaseVersion}, nil
}

// Resolve requires an exact active version. A compatible previous release may
// be explicitly restored, but a cached old package receives no implicit grant.
func (s *PairService) Resolve(ctx context.Context, id uint64, appID, role, version string) (LiveMiniapp, error) {
	p, err := s.load(ctx, id, true)
	if err != nil {
		return LiveMiniapp{}, err
	}
	a := p.app(role)
	if a == nil || a.AppID != appID || a.ReleaseVersion != version || version == "" {
		return LiveMiniapp{}, ErrPairForbidden
	}
	return s.live(p, role)
}

// ResolvePeer resolves both ends from the same current garden snapshot. Never
// search for an app by role alone on a dedicated path.
func (s *PairService) ResolvePeer(ctx context.Context, source LiveMiniapp) (LiveMiniapp, error) {
	p, err := s.load(ctx, source.KindergartenID, true)
	if err != nil {
		return LiveMiniapp{}, err
	}
	active, err := s.live(p, source.Target.Role)
	if err != nil {
		return LiveMiniapp{}, err
	}
	if active != source {
		return LiveMiniapp{}, ErrPairForbidden
	}
	if err := s.compatible(p); err != nil {
		return LiveMiniapp{}, err
	}
	return s.live(p, p.peer(p.app(source.Target.Role)).Role)
}
func (s *PairService) compatible(p pairState) error {
	a, err := s.receipt(p, p.teacher)
	if err != nil {
		return err
	}
	b, err := s.receipt(p, p.parent)
	if err != nil {
		return err
	}
	if err = s.catalog.CheckMatrix([]issuance.Receipt{a}, []issuance.Receipt{b}); err != nil {
		return ErrPairConflict
	}
	return nil
}
