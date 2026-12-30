package service

import (
	"context"
	"errors"
	"strconv"

	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
	"kindergarten-server/internal/repository"
)

// Keep sensitive account fields in this request only. No positive authorization
// cache is shared between requests, servers, apps or assignments.
type miniSession struct {
	write     *writeScope
	retryOnly bool
	pairs     *PairService
	app       LiveMiniapp
	proof     auth.DedicatedSession
	uid       uint64
	openID    string
	phone     string
}

func (miniSession) String() string     { return "miniSession{redacted}" }
func (m miniSession) GoString() string { return m.String() }

type miniSessionKey struct{}

func (m miniSession) context(ctx context.Context) context.Context {
	return context.WithValue(auth.WithWeChatTarget(ctx, m.app.Target), miniSessionKey{}, m)
}
func sessionFrom(ctx context.Context) (miniSession, bool) {
	v, ok := ctx.Value(miniSessionKey{}).(miniSession)
	return v, ok
}
func visiblePhone(ctx context.Context, user *domain.User) string {
	if m, ok := sessionFrom(ctx); ok {
		if user.ID != m.uid {
			return ""
		}
		return maskPhone(m.phone)
	}
	return maskPhone(user.Phone)
}

func authSourceError(err error) error {
	switch {
	case err == nil:
		return nil
	case errors.Is(err, ErrPairForbidden), errors.Is(err, ErrTokenRevoked):
		return ErrTokenRevoked
	case errors.Is(err, ErrClientIdentityConflict), errors.Is(err, repository.ErrOpaqueIdentifierConflict), errors.Is(err, repository.ErrUserIdentityExists), errors.Is(err, gorm.ErrRecordNotFound):
		return ErrClientIdentityConflict
	default:
		return ErrAuthStorageUnavailable
	}
}

// Read all rows from the same transaction snapshot. Before a write, acquire
// the same garden lock as registration, suspension and roster changes.
func (s *PairService) currentApp(tx *gorm.DB, id uint64, role string, write bool) (LiveMiniapp, error) {
	if s == nil || id == 0 {
		return LiveMiniapp{}, ErrPairForbidden
	}
	if write {
		if err := lockDedicatedGarden(tx, id); err != nil {
			return LiveMiniapp{}, err
		}
	} else {
		var kg domain.Kindergarten
		if err := tx.Select("id", "status", "app_channel").First(&kg, id).Error; err != nil {
			return LiveMiniapp{}, err
		}
		if kg.Status != domain.KindergartenStatusActive || kg.AppChannel != domain.AppChannelDedicated {
			return LiveMiniapp{}, ErrPairForbidden
		}
	}
	state, err := readState(tx, id)
	if err != nil {
		return LiveMiniapp{}, err
	}
	return s.live(state, role)
}

func checkPendingSource(tx *gorm.DB, user *domain.User) error {
	if user.Phone != "" || user.PasswordHash != "" || user.IDCardNumber != "" || user.MustChangePassword {
		return ErrClientIdentityConflict
	}
	// Include soft-deleted history. A formerly assigned account is not a blank
	// pending identity just because its current roles have all been withdrawn.
	var occupied bool
	err := tx.Raw(`SELECT (EXISTS(SELECT 1 FROM user_roles WHERE user_id=?)
 OR EXISTS(SELECT 1 FROM dedicated_contacts WHERE user_id=?)
 OR EXISTS(SELECT 1 FROM teacher_profiles WHERE user_id=?)
 OR EXISTS(SELECT 1 FROM parent_profiles WHERE user_id=?)
 OR EXISTS(SELECT 1 FROM student_parents WHERE user_id=?)
 OR (SELECT COUNT(*) FROM user_identities WHERE user_id=?)<>1)`, user.ID, user.ID, user.ID, user.ID, user.ID, user.ID).Scan(&occupied).Error
	if err != nil {
		return err
	}
	if occupied {
		return ErrClientIdentityConflict
	}
	return nil
}

// A legacy employee may still serve two gardens in the same role. An
// additional family, role without garden or duplicate local grant is ambiguous.
func assignmentContact(tx *gorm.DB, uid, kg uint64, role string) (*domain.DedicatedContact, error) {
	var roles []domain.UserRole
	if err := tx.Select("role", "kindergarten_id").Where("user_id=?", uid).Find(&roles).Error; err != nil {
		return nil, err
	}
	local := 0
	for _, r := range roles {
		if r.Role != role || r.KindergartenID == nil || *r.KindergartenID == 0 {
			return nil, ErrClientIdentityConflict
		}
		if *r.KindergartenID == kg {
			local++
		}
	}
	if local != 1 {
		return nil, ErrClientIdentityConflict
	}
	c, err := repository.NewDedicatedContactRepo(tx).FindByUser(tx.Statement.Context, kg, role, uid, false)
	if err != nil {
		return nil, err
	}
	if c == nil || !c.Confirmed || !c.Active || c.AuthVersion == 0 || c.ID == 0 || c.Phone == "" || domain.NormalizeDedicatedPhone(c.Phone) != c.Phone {
		return nil, ErrClientIdentityConflict
	}
	var model any
	switch role {
	case domain.ClientRoleParent:
		model = &domain.ParentProfile{}
	case domain.ClientRoleTeacher:
		model = &domain.TeacherProfile{}
	default:
		return nil, ErrClientIdentityConflict
	}
	var count int64
	if err = tx.Model(model).Where("user_id=? AND kindergarten_id=? AND status=1", uid, kg).Count(&count).Error; err != nil {
		return nil, err
	}
	if count != 1 {
		return nil, ErrClientIdentityConflict
	}
	return c, nil
}

// Only established sessions can use retained album access. Binding and
// background work keep the original full-membership requirement.
func activeAssignment(tx *gorm.DB, uid, kg uint64, role string) (*domain.DedicatedContact, error) {
	c, restricted, err := assignmentForLogin(tx, uid, kg, role)
	if restricted {
		return nil, ErrClientIdentityConflict
	}
	return c, err
}

func assignmentForLogin(tx *gorm.DB, uid, kg uint64, role string) (*domain.DedicatedContact, bool, error) {
	c, err := assignmentContact(tx, uid, kg, role)
	if err != nil || role != domain.ClientRoleParent {
		return c, false, err
	}
	var children []domain.Student
	err = tx.Table("student_parents sp").Select("st.status, st.status_changed_at").
		Joins("JOIN students st ON st.id=sp.student_id AND st.deleted_at IS NULL").
		Joins("JOIN classes cl ON cl.id=st.class_id AND cl.kindergarten_id=st.kindergarten_id AND cl.deleted_at IS NULL").
		Where("sp.user_id=? AND sp.deleted_at IS NULL AND st.kindergarten_id=?", uid, kg).Scan(&children).Error
	if err != nil {
		return nil, false, err
	}
	now := tx.NowFunc()
	retained := false
	for i := range children {
		if children[i].Status == 1 {
			return c, false, nil
		}
		if dedicatedAlbumAllowed(&children[i], now) {
			retained = true
		}
	}
	if retained {
		return c, true, nil
	}
	return nil, false, ErrClientIdentityConflict
}

func (s *PairService) grant(tx *gorm.DB, app LiveMiniapp, uid uint64, openID string, pending bool) (miniSession, error) {
	m, err := s.loginGrant(tx, app, uid, openID, pending)
	if m.proof.AlbumReadOnly {
		return miniSession{}, ErrClientIdentityConflict
	}
	return m, err
}

func (s *PairService) loginGrant(tx *gorm.DB, app LiveMiniapp, uid uint64, openID string, pending bool) (miniSession, error) {
	if uid == 0 || openID == "" {
		return miniSession{}, ErrClientIdentityConflict
	}
	identity, err := repository.NewUserIdentityRepo(tx).FindByUserAndApp(tx.Statement.Context, uid, app.Target.AppID)
	if err != nil {
		return miniSession{}, err
	}
	if identity == nil || identity.ID == 0 || identity.OpenID != openID {
		return miniSession{}, ErrClientIdentityConflict
	}
	var user domain.User
	if err = tx.First(&user, uid).Error; err != nil {
		return miniSession{}, err
	}
	proof := auth.DedicatedSession{Role: app.Target.Role, ReleaseVersion: app.ReleaseVersion, ApplicationVersion: app.AuthVersion, IdentityID: identity.ID}
	m := miniSession{pairs: s, app: app, uid: uid, openID: openID, proof: proof}
	if pending {
		return m, checkPendingSource(tx, &user)
	}
	c, restricted, err := assignmentForLogin(tx, uid, app.KindergartenID, app.Target.Role)
	if err != nil {
		return miniSession{}, err
	}
	m.proof.AlbumReadOnly = restricted
	m.proof.MemberVersion = c.AuthVersion
	m.proof.ContactID = c.ID
	m.phone = c.Phone
	return m, nil
}

func (s *AuthService) loginDedicated(ctx context.Context, client *domain.Client, req WeChatLoginRequest) (*LoginResult, error) {
	if req.InvalidDedicatedFields || req.KindergartenID == 0 || !issuance.ValidVersion(req.ReleaseVersion) ||
		(req.Role != domain.ClientRoleParent && req.Role != domain.ClientRoleTeacher) {
		return nil, ErrInvalidWeChatLogin
	}
	if req.KindergartenID != client.ScopeID || req.Role != client.Role || s.pairs == nil {
		return nil, ErrClientUnavailable
	}
	live, err := s.pairs.Resolve(ctx, client.ScopeID, client.AppID, client.Role, req.ReleaseVersion)
	if errors.Is(err, ErrPairForbidden) {
		return nil, ErrClientUnavailable
	}
	if err != nil {
		return nil, ErrAuthStorageUnavailable
	}
	wx, err := s.wx.Code2Session(auth.WithWeChatTarget(ctx, live.Target), req.Code, client.Role)
	if errors.Is(err, auth.ErrInvalidLoginCode) {
		return nil, ErrWeChatLoginFailed
	}
	if err != nil || wx == nil || wx.OpenID == "" {
		// No fallback to another application, and no upstream diagnostics in the response.
		return nil, ErrAuthStorageUnavailable
	}
	var m miniSession
	var user *domain.User
	var identity *domain.UserIdentity
	var roles []domain.UserRole
	err = s.pairs.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		current, e := s.pairs.currentApp(tx, client.ScopeID, client.Role, true)
		if e != nil {
			return e
		}
		if current != live {
			return ErrPairForbidden
		}
		user, identity, e = repository.NewUserIdentityRepo(tx).FindOrCreatePendingIdentity(ctx, client.AppID, wx.OpenID, wx.UnionID)
		if e != nil {
			return e
		}
		if e = tx.Where("user_id=? AND kindergarten_id=? AND role=?", user.ID, client.ScopeID, client.Role).Find(&roles).Error; e != nil {
			return e
		}
		m, e = s.pairs.loginGrant(tx, current, user.ID, wx.OpenID, len(roles) == 0)
		return e
	})
	if errors.Is(err, ErrPairForbidden) || errors.Is(err, ErrPairNotFound) {
		return nil, ErrClientUnavailable
	}
	if err != nil {
		return nil, authSourceError(err)
	}
	login, err := s.issueClientTokens(m.context(ctx), user, roles, client, identity)
	switch {
	case errors.Is(err, ErrIdentityUnbound):
		return nil, ErrClientIdentityConflict
	case errors.Is(err, ErrKindergartenSuspended), errors.Is(err, ErrPairForbidden):
		return nil, ErrClientUnavailable
	}
	return login, err
}

func (m miniSession) matches(userID, kg uint64, roles []string, client *domain.Client, id *domain.UserIdentity) bool {
	if client == nil || id == nil || userID != m.uid || id.UserID != userID || id.ID != m.proof.IdentityID || id.OpenID != m.openID || id.AppID != m.app.Target.AppID || client.Role != m.proof.Role || client.AppID != id.AppID || client.ScopeID != m.app.KindergartenID || client.ScopeKind != domain.ClientScopeKindergarten {
		return false
	}
	return validMiniRoles(m.proof, client.ScopeID, kg, roles)
}
func validMiniRoles(p auth.DedicatedSession, scope, kg uint64, roles []string) bool {
	if p.AlbumReadOnly && (p.ContactID == 0 || p.Role != domain.ClientRoleParent) {
		return false
	}
	if p.ContactID == 0 {
		return p.MemberVersion == 0 && kg == 0 && len(roles) == 0
	}
	return p.MemberVersion > 0 && kg == scope && len(roles) == 1 && roles[0] == p.Role
}

func (s *PairService) checkGrant(ctx context.Context, uid, kg uint64, appID, openID string, p *auth.DedicatedSession) (miniSession, error) {
	if p == nil || s == nil || s.db == nil || uid == 0 || kg == 0 || appID == "" || openID == "" {
		return miniSession{}, ErrTokenRevoked
	}
	var m miniSession
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		a, e := s.currentApp(tx, kg, p.Role, false)
		if e != nil {
			return e
		}
		if a.Target.AppID != appID || p.ReleaseVersion != a.ReleaseVersion || p.ApplicationVersion != a.AuthVersion {
			return ErrTokenRevoked
		}
		m, e = s.loginGrant(tx, a, uid, openID, p.ContactID == 0)
		if e != nil {
			return e
		}
		if m.proof != *p {
			return ErrTokenRevoked
		}
		return nil
	})
	if err != nil {
		// Existing credentials are revoked, but a concurrent login should
		// report the same disabled application as the initial check.
		if errors.Is(err, ErrPairForbidden) {
			return miniSession{}, errors.Join(ErrTokenRevoked, ErrPairForbidden)
		}
		if errors.Is(authSourceError(err), ErrAuthStorageUnavailable) {
			return miniSession{}, ErrAuthStorageUnavailable
		}
		return miniSession{}, ErrTokenRevoked
	}
	return m, nil
}

// DedicatedRequest validates a signed access scope against current assignments
// on each request. Missing or legacy proofs cannot be upgraded implicitly.
func (s *AuthService) DedicatedRequest(ctx context.Context, claims *auth.AccessClaims) (context.Context, error) {
	if s == nil || claims == nil || claims.ClientScopeKind != domain.ClientScopeKindergarten || claims.Dedicated == nil || claims.IdentityID == 0 || claims.IdentityID != claims.Dedicated.IdentityID || !validMiniRoles(*claims.Dedicated, claims.ClientScopeID, claims.KindergartenID, claims.Roles) {
		return ctx, ErrTokenRevoked
	}
	uid, err := strconv.ParseUint(claims.UserID, 10, 64)
	if err != nil {
		return ctx, ErrTokenRevoked
	}
	m, err := s.pairs.checkGrant(ctx, uid, claims.ClientScopeID, claims.AppID, claims.OpenID, claims.Dedicated)
	if err != nil {
		return ctx, err
	}
	if m.proof.ContactID != 0 {
		m.write = &writeScope{}
	}
	return m.context(ctx), nil
}

// Must be the first operation in a mutation transaction. This serializes
// revocation and writes without holding a lock during external I/O.
func (m miniSession) lockGrant(tx *gorm.DB, uid, kg uint64, role string) error {
	if m.proof.AlbumReadOnly {
		return ErrTokenRevoked
	}
	return m.lockSession(tx, uid, kg, role)
}

// The garden lock serializes registry changes, but local delivery files
// can change independently. Pending writes repeat this check before commit.
func (m miniSession) lockApp(tx *gorm.DB) error {
	active, err := m.pairs.currentApp(tx, m.app.KindergartenID, m.proof.Role, true)
	if err != nil {
		return authSourceError(err)
	}
	if active != m.app {
		return ErrTokenRevoked
	}
	return nil
}

// Read-only grants can authorize an album read or a privacy consent.
// All ordinary writes use lockGrant, which explicitly rejects this mode.
func (m miniSession) lockSession(tx *gorm.DB, uid, kg uint64, role string) error {
	if m.pairs == nil || m.uid != uid || m.app.KindergartenID != kg || m.proof.Role != role {
		return ErrTokenRevoked
	}
	if err := m.lockApp(tx); err != nil {
		return err
	}
	v, err := m.pairs.loginGrant(tx, m.app, uid, m.openID, m.proof.ContactID == 0)
	if err != nil {
		if errors.Is(authSourceError(err), ErrAuthStorageUnavailable) {
			return ErrAuthStorageUnavailable
		}
		return ErrTokenRevoked
	}
	if v.proof != m.proof {
		return ErrTokenRevoked
	}
	return nil
}
