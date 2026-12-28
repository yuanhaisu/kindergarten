package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

// One immutable receipt per identity, never an alternate grant. A retry needs
// the same signed pending account, the same request and a still-live assignment.
type bindingReceipt struct {
	IdentityID         uint64
	KindergartenID     uint64
	Role               string
	SourceUserID       uint64
	TargetUserID       uint64
	ApplicationVersion uint64
	ContactID          uint64
	MemberVersion      uint64
	RequestDigest      string `json:"-"`
	CreatedAt          time.Time
}

func (bindingReceipt) TableName() string { return "miniapp_bindings" }

func requestDigest(parts ...string) string {
	b, _ := json.Marshal(parts)
	digest := sha256.Sum256(b)
	return hex.EncodeToString(digest[:])
}

func readBinding(db *gorm.DB, id uint64) (*bindingReceipt, error) {
	var receipt bindingReceipt
	err := db.Where("identity_id=?", id).Take(&receipt).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, nil
	}
	if err != nil {
		return nil, ErrAuthStorageUnavailable
	}
	return &receipt, nil
}
func (r bindingReceipt) matches(uid, kg uint64, p auth.DedicatedSession) bool {
	return uid != 0 && r.SourceUserID == uid && r.KindergartenID == kg && r.Role == p.Role && r.ApplicationVersion == p.ApplicationVersion && r.IdentityID == p.IdentityID && r.TargetUserID != 0 && r.TargetUserID != uid && r.ContactID > 0 && r.MemberVersion > 0
}

// Only the corresponding bind route may accept a completed pending proof.
// It conveys no business role and cannot start another transfer.
func (s *AuthService) DedicatedBindRetry(ctx context.Context, claims *auth.AccessClaims, role string) (context.Context, error) {
	if s == nil || s.pairs == nil || s.pairs.db == nil || claims == nil || claims.Dedicated == nil || claims.ClientScopeKind != domain.ClientScopeKindergarten || claims.KindergartenID != 0 || len(claims.Roles) > 0 {
		return ctx, ErrTokenRevoked
	}
	p := *claims.Dedicated
	if claims.IdentityID == 0 || claims.IdentityID != p.IdentityID || p.ContactID != 0 || p.MemberVersion != 0 || p.Role != role {
		return ctx, ErrTokenRevoked
	}
	uid, err := strconv.ParseUint(claims.UserID, 10, 64)
	if err != nil {
		return ctx, ErrTokenRevoked
	}
	r, err := readBinding(s.pairs.db.WithContext(ctx), p.IdentityID)
	if err != nil {
		return ctx, err
	}
	if r == nil || !r.matches(uid, claims.ClientScopeID, p) {
		return ctx, ErrTokenRevoked
	}
	proof := p
	proof.ContactID = r.ContactID
	proof.MemberVersion = r.MemberVersion
	m, err := s.pairs.checkGrant(ctx, r.TargetUserID, r.KindergartenID, claims.AppID, claims.OpenID, &proof)
	if err != nil {
		return ctx, err
	}
	pending := miniSession{pairs: s.pairs, app: m.app, uid: uid, openID: m.openID, proof: p, retryOnly: true}
	return pending.context(ctx), nil
}

// A dedicated session has already passed request authentication. A failed
// registry read must neither send it down the shared path nor suggest an update.
func resolveBindClient(ctx context.Context, clients ClientResolver, appID string) (*domain.Client, error) {
	client, err := clients.ResolveEnabledByAppID(ctx, appID)
	m, dedicated := sessionFrom(ctx)
	if err != nil {
		if dedicated && !errors.Is(err, ErrClientNotFound) && !errors.Is(err, ErrClientDisabled) && !errors.Is(err, repository.ErrOpaqueIdentifierConflict) {
			return nil, ErrAuthStorageUnavailable
		}
		return nil, ErrClientUnavailable
	}
	if client == nil || client.AppID != appID {
		return nil, ErrClientUnavailable
	}
	if dedicated && (client.ScopeKind != domain.ClientScopeKindergarten || client.ScopeID != m.app.KindergartenID || client.AppID != m.app.Target.AppID || client.Role != m.proof.Role) {
		return nil, ErrTokenRevoked
	}
	return client, nil
}

func pendingBinding(ctx context.Context, client *domain.Client, uid, identityID uint64, openID string) (miniSession, error) {
	m, ok := sessionFrom(ctx)
	if !ok || m.uid == 0 || m.uid != uid || m.proof.IdentityID != identityID || m.proof.ContactID != 0 || m.proof.MemberVersion != 0 || m.proof.IdentityID == 0 ||
		m.app.KindergartenID != client.ScopeID || m.app.Target.AppID != client.AppID || m.app.Target.Role != client.Role || m.openID != openID || openID == "" {
		return miniSession{}, ErrTokenRevoked
	}
	return m, nil
}

type bindInput struct {
	digest     string
	invite     string
	phone      string
	publicCode string
}

func (s *AuthService) bindDedicatedParent(ctx context.Context, client *domain.Client, in ParentBindPhoneInput) (*ParentBindPhoneResult, error) {
	m, err := pendingBinding(ctx, client, in.UserID, in.IdentityID, in.OpenID)
	if err != nil {
		return nil, err
	}
	if in.KindergartenID != 0 && in.KindergartenID != client.ScopeID {
		return nil, ErrBindPhoneChannelMismatch
	}
	if in.PublicCode != "" {
		kg, e := s.bindKindergartens.FindByID(ctx, client.ScopeID)
		if e != nil {
			return nil, ErrAuthStorageUnavailable
		}
		if kg == nil || kg.PublicCode != in.PublicCode {
			return nil, ErrBindPhoneChannelMismatch
		}
	}
	code := in.WxPhoneCode
	if strings.TrimSpace(code) == "" || len(code) > 1024 {
		return nil, ErrBindPhoneCodeInvalid
	}
	input := bindInput{digest: requestDigest("parent", code, in.PublicCode, strconv.FormatUint(in.KindergartenID, 10)), publicCode: in.PublicCode}
	bound, err := s.commitPhoneBinding(ctx, m, in, input)
	if err != nil {
		return nil, err
	}
	login, err := s.issueBoundTokens(ctx, bound, client)
	if err != nil {
		return nil, err
	}
	if len(login.User.Roles) != 1 {
		return nil, ErrTokenRevoked
	}
	return &ParentBindPhoneResult{LoginResult: login, Kindergartens: []ParentBoundKindergarten{{KindergartenID: client.ScopeID, KindergartenName: login.User.Roles[0].KindergartenName}}}, nil
}

func (s *AuthService) bindDedicatedTeacher(ctx context.Context, client *domain.Client, req BindInviteRequest) (*LoginResult, error) {
	m, err := pendingBinding(ctx, client, req.UserID, req.IdentityID, req.OpenID)
	if err != nil {
		return nil, ErrTokenRevoked
	}
	if len(req.InviteCode) > 64 || req.InviteCode == "" || strings.TrimSpace(req.InviteCode) != req.InviteCode {
		return nil, ErrBindInviteInvalid
	}
	input := bindInput{invite: req.InviteCode, digest: requestDigest("teacher", req.InviteCode)}
	bound, err := commitBinding(m.pairs.db.WithContext(ctx), m, input)
	if err != nil {
		return nil, err
	}
	return s.issueBoundTokens(ctx, bound, client)
}

func resolveBindMember(tx *gorm.DB, m miniSession, input bindInput) (uint64, *domain.TeacherInvitation, error) {
	kg, role := m.app.KindergartenID, m.proof.Role
	if role == domain.ClientRoleTeacher {
		var inv domain.TeacherInvitation
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("token=? AND kindergarten_id=?", input.invite, kg).First(&inv).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return 0, nil, ErrBindInviteInvalid
		}
		if err != nil {
			return 0, nil, ErrAuthStorageUnavailable
		}
		// Never disclose another garden's invitation state or a collation-only
		// token match. Only an exact, local code can report prior consumption.
		if inv.Token != input.invite || !inv.ExpiresAt.After(time.Now()) {
			return 0, nil, ErrBindInviteInvalid
		}
		if inv.Status == domain.TeacherInvitationUsed {
			return 0, nil, ErrBindInviteUsed
		}
		if inv.Status != domain.TeacherInvitationPending {
			return 0, nil, ErrBindInviteInvalid
		}
		return inv.UserID, &inv, nil
	}
	if role != domain.ClientRoleParent || input.phone == "" {
		return 0, nil, ErrTokenRevoked
	}
	if input.publicCode != "" {
		var k domain.Kindergarten
		if err := tx.Select("id", "public_code").First(&k, kg).Error; err != nil {
			return 0, nil, ErrAuthStorageUnavailable
		}
		if k.PublicCode != input.publicCode {
			return 0, nil, ErrBindPhoneChannelMismatch
		}
	}
	c, err := repository.NewDedicatedContactRepo(tx).FindByPhone(tx.Statement.Context, kg, role, input.phone, true)
	if err != nil {
		return 0, nil, ErrAuthStorageUnavailable
	}
	if c == nil {
		return 0, nil, ErrBindPhoneNotEnrolled
	}
	if !c.Active || !c.Confirmed || c.Phone != input.phone {
		return 0, nil, ErrClientIdentityConflict
	}
	// The dedicated unique key does not cover unconverted roster entries.
	// Recheck them under the garden lock. Prior use alone is harmless once
	// the garden has reviewed the current contact.
	if _, err := contactHistory(tx, kg, role, input.phone, c.UserID); err != nil {
		if errors.Is(err, ErrDedicatedContactReview) {
			return 0, nil, ErrClientIdentityConflict
		}
		return 0, nil, ErrAuthStorageUnavailable
	}
	return c.UserID, nil, nil
}

// All local mutations, including the audit, share a single transaction. No
// network call is made while holding a garden, person or invitation lock.
func commitBinding(db *gorm.DB, m miniSession, input bindInput) (miniSession, error) {
	var bound miniSession
	err := db.Transaction(func(tx *gorm.DB) error {
		if e := m.lockApp(tx); e != nil {
			return e
		}
		receipt, e := readBinding(tx, m.proof.IdentityID)
		if e != nil {
			return e
		}
		if receipt != nil {
			if !receipt.matches(m.uid, m.app.KindergartenID, m.proof) || receipt.RequestDigest != input.digest {
				return ErrTokenRevoked
			}
			bound, e = m.pairs.grant(tx, m.app, receipt.TargetUserID, m.openID, false)
			if e != nil {
				if errors.Is(authSourceError(e), ErrAuthStorageUnavailable) {
					return ErrAuthStorageUnavailable
				}
				return ErrTokenRevoked
			}
			expected := m.proof
			expected.ContactID, expected.MemberVersion = receipt.ContactID, receipt.MemberVersion
			if bound.proof != expected {
				return ErrTokenRevoked
			}
			return nil
		}
		if m.retryOnly {
			return ErrTokenRevoked
		}
		bound, e = transferPending(tx, m, input)
		if e != nil {
			return e
		}
		return m.lockApp(tx)
	})
	if err != nil {
		switch {
		case errors.Is(err, ErrTokenRevoked), errors.Is(err, ErrClientIdentityConflict),
			errors.Is(err, ErrBindInviteInvalid), errors.Is(err, ErrBindInviteUsed),
			errors.Is(err, ErrBindPhoneChannelMismatch), errors.Is(err, ErrBindPhoneNotEnrolled):
			return miniSession{}, err
		default:
			return miniSession{}, ErrAuthStorageUnavailable
		}
	}
	return bound, nil
}

// Re-fetch the exact new membership for signing, including after a retry.
func (s *AuthService) issueBoundTokens(ctx context.Context, bound miniSession, client *domain.Client) (*LoginResult, error) {
	ctx = bound.context(ctx)
	user, err := s.userRepo.FindByID(ctx, bound.uid)
	if err != nil {
		return nil, ErrAuthStorageUnavailable
	}
	if user == nil {
		return nil, ErrTokenRevoked
	}
	roles, err := s.userRoleRepo.FindByUserID(ctx, bound.uid)
	if err != nil {
		return nil, ErrAuthStorageUnavailable
	}
	roles = filterRolesByKindergarten(filterRolesByFamily(roles, client.Role), client.ScopeID)
	id, err := s.clientIdentity(ctx, bound.uid, client.AppID)
	if err != nil && !errors.Is(err, ErrIdentityUnbound) {
		return nil, ErrAuthStorageUnavailable
	}
	if err != nil || id.ID != bound.proof.IdentityID || id.OpenID != bound.openID {
		return nil, ErrTokenRevoked
	}
	result, err := s.issueClientTokens(ctx, user, roles, client, id)
	if err != nil {
		return nil, err
	}
	// Binding and receipt replay are authorized by the pending session.
	// Only the newly bound session may request media, even when an avatar
	// was selected between the first successful bind and its retry.
	result.User.Avatar = ""
	return result, nil
}

func transferPending(tx *gorm.DB, m miniSession, input bindInput) (miniSession, error) {
	kg, role := m.app.KindergartenID, m.proof.Role
	var source domain.User
	lock := clause.Locking{Strength: "UPDATE"}
	if err := tx.Clauses(lock).First(&source, m.uid).Error; err != nil {
		return miniSession{}, authSourceError(err)
	}
	var id domain.UserIdentity
	if err := tx.Clauses(lock).First(&id, m.proof.IdentityID).Error; err != nil {
		return miniSession{}, authSourceError(err)
	}
	if id.AppID != m.app.Target.AppID || id.OpenID != m.openID || id.UserID != m.uid {
		return miniSession{}, ErrTokenRevoked
	}
	if err := checkPendingSource(tx, &source); err != nil {
		return miniSession{}, authSourceError(err)
	}
	uid, inv, err := resolveBindMember(tx, m, input)
	if err != nil {
		return miniSession{}, err
	}
	if uid == 0 || uid == m.uid {
		return miniSession{}, ErrClientIdentityConflict
	}
	if _, err = lockRosterMember(tx, kg, role, uid, true); err != nil {
		if errors.Is(err, ErrSupportUserNotFound) || errors.Is(err, ErrDedicatedContactReview) {
			return miniSession{}, ErrClientIdentityConflict
		}
		return miniSession{}, ErrAuthStorageUnavailable
	}
	c, err := activeAssignment(tx, uid, kg, role)
	if err != nil {
		return miniSession{}, authSourceError(err)
	}
	if role == domain.ClientRoleParent && c.Phone != input.phone {
		return miniSession{}, ErrClientIdentityConflict
	}
	if err = localIdentityRemains(tx, kg, role, uid); err != nil {
		if errors.Is(err, ErrSupportIdentityRemains) {
			return miniSession{}, ErrClientIdentityConflict
		}
		return miniSession{}, ErrAuthStorageUnavailable
	}
	moved := tx.Model(&domain.UserIdentity{}).Where("id=? AND user_id=? AND BINARY app_id=BINARY ? AND BINARY open_id=BINARY ?", id.ID, m.uid, id.AppID, id.OpenID).Update("user_id", uid)
	if repository.IsDuplicateKey(moved.Error) {
		return miniSession{}, ErrClientIdentityConflict
	}
	if moved.Error != nil || moved.RowsAffected != 1 {
		return miniSession{}, ErrAuthStorageUnavailable
	}
	action := "bind_parent_phone"
	if inv != nil {
		action = "bind_invite"
		result := tx.Model(&domain.TeacherInvitation{}).Where("id=? AND user_id=? AND kindergarten_id=? AND status=? AND expires_at>?", inv.ID, uid, kg, domain.TeacherInvitationPending, time.Now()).Update("status", domain.TeacherInvitationUsed)
		if result.Error != nil {
			return miniSession{}, ErrAuthStorageUnavailable
		}
		if result.RowsAffected != 1 {
			return miniSession{}, ErrBindInviteInvalid
		}
	}
	r := bindingReceipt{IdentityID: id.ID, KindergartenID: kg, Role: role, SourceUserID: m.uid, TargetUserID: uid, ApplicationVersion: m.app.AuthVersion, ContactID: c.ID, MemberVersion: c.AuthVersion, RequestDigest: input.digest, CreatedAt: time.Now()}
	if err = tx.Create(&r).Error; err != nil {
		return miniSession{}, ErrAuthStorageUnavailable
	}
	if err = tx.Create(&domain.OperationLog{KindergartenID: kg, UserID: uid, Module: "auth", Action: action, TargetType: "user", TargetID: uid, Detail: fmt.Sprintf(`{"app_id":%q,"role":%q}`, id.AppID, role)}).Error; err != nil {
		return miniSession{}, ErrAuthStorageUnavailable
	}
	fresh, err := m.pairs.grant(tx, m.app, uid, id.OpenID, false)
	return fresh, authSourceError(err)
}
