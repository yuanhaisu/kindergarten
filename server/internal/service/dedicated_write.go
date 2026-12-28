package service

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"sync"

	"gorm.io/gorm"
	"gorm.io/gorm/callbacks"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
)

// The handler resolves a member once. The selected class or child is supplied
// only by the portal resolver, never by an unverified request parameter.
type writeScope struct {
	mu             sync.Mutex
	class, student uint64
	invalid        bool
	denial         error
}

// This marker belongs only to the guarded unlink statement. It is never
// installed on the request, where a different write could inherit it.
const withdrawnUnbindKey = "kindergarten:withdrawn_unbind"

type withdrawnUnbind struct{ student, class uint64 }

func selectWriteTarget(ctx context.Context, uid, kg, class, student uint64, role string) error {
	m, ok := sessionFrom(ctx)
	if !ok || m.write == nil {
		return nil
	}
	s := m.write
	s.mu.Lock()
	defer s.mu.Unlock()
	// Resolving a teacher's class may precede selecting a single record in that class.
	// Once selected, the student cannot change or be dropped from the scope.
	narrow := role == domain.ClientRoleTeacher && s.student == 0 && student != 0
	if uid != m.uid || kg != m.app.KindergartenID || role != m.proof.Role || class == 0 ||
		(s.class != 0 && (s.class != class || (s.student != student && !narrow))) {
		s.invalid = true
		s.denial = ErrTokenRevoked
		return ErrTokenRevoked
	}
	s.class, s.student = class, student
	return nil
}

// InstallDedicatedWriteGuard must run before serving requests. Only bound
// dedicated HTTP sessions opt into these checks. Pending binds and consents
// use their own transaction-specific proof, shared and admin flows are unchanged.
func InstallDedicatedWriteGuard(db *gorm.DB) error {
	const key = "kindergarten:dedicated_write"
	cb := db.Callback()
	if err := cb.Create().Before("gorm:before_create").After("gorm:begin_transaction").Register(key, guardDedicatedCreate); err != nil {
		return err
	}
	if err := cb.Update().Before("gorm:before_update").After("gorm:begin_transaction").Register(key, guardDedicatedWrite); err != nil {
		return err
	}
	if err := cb.Delete().Before("gorm:before_delete").After("gorm:begin_transaction").Register(key, guardDedicatedWrite); err != nil {
		return err
	}
	// GORM Exec does not start a default transaction. For authenticated raw
	// writes, begin and finish on the same connection. A caller transaction
	// remains the caller's responsibility.
	if err := cb.Raw().Before("gorm:raw").Register(key, func(q *gorm.DB) {
		if !requiresRawGuard(q) {
			return
		}
		callbacks.BeginTransaction(q)
		guardDedicatedWrite(q)
	}); err != nil {
		return err
	}
	return cb.Raw().After("gorm:raw").Register(key+"_finish", func(q *gorm.DB) {
		if requiresRawGuard(q) {
			callbacks.CommitOrRollbackTransaction(q)
		}
	})
}

func requiresRawGuard(q *gorm.DB) bool {
	m, ok := sessionFrom(q.Statement.Context)
	if !ok || m.write == nil {
		return false
	}
	// Never block rollback to a savepoint in an existing transaction.
	text := q.Statement.SQL.String()
	return !strings.HasPrefix(text, "ROLLBACK TO SAVEPOINT ") && !strings.HasPrefix(text, "SAVEPOINT ")
}

// DedicatedWriteDenial reports a late authorization failure even when an
// older repository wraps the error, or performs the write as a side effect.
func DedicatedWriteDenial(ctx context.Context) error {
	m, ok := sessionFrom(ctx)
	if !ok || m.write == nil {
		return nil
	}
	m.write.mu.Lock()
	defer m.write.mu.Unlock()
	return m.write.denial
}
func (s *writeScope) reject(q *gorm.DB, err error) {
	s.mu.Lock()
	if s.denial == nil {
		s.denial = err
	}
	s.mu.Unlock()
	_ = q.AddError(err)
}

// Only an insert of the internal, typed consent for this exact session
// qualifies for the album exception. Table names on raw statements, updates
// and deletes do not grant an exception.
func guardDedicatedCreate(q *gorm.DB) {
	var consent *miniConsent
	if q.Statement.Table == (miniConsent{}).TableName() {
		consent, _ = q.Statement.Dest.(*miniConsent)
	}
	guardDedicatedMutation(q, consent)
}

func guardDedicatedWrite(q *gorm.DB) {
	guardDedicatedMutation(q, nil)
}

func guardDedicatedMutation(q *gorm.DB, consent *miniConsent) {
	if q.Error != nil {
		return
	}
	m, ok := sessionFrom(q.Statement.Context)
	if !ok || m.write == nil {
		return
	}
	if _, ok := q.Statement.ConnPool.(gorm.TxCommitter); !ok || q.DryRun {
		m.write.reject(q, ErrAuthStorageUnavailable)
		return
	}
	// Do not inherit the caller's table, conditions, or SQL. The new statement
	// uses exactly the connection/transaction on which the write will run.
	tx := q.Session(&gorm.Session{NewDB: true})
	if err := m.checkWrite(tx, consent); err != nil {
		m.write.reject(q, err)
	}
}

func (m miniSession) checkWrite(tx *gorm.DB, consent *miniConsent) error {
	m.write.mu.Lock()
	class, student, invalid, denial := m.write.class, m.write.student, m.write.invalid, m.write.denial
	m.write.mu.Unlock()
	if denial != nil {
		return denial
	}
	if invalid || m.pairs == nil || m.app.Target.Role != m.proof.Role || m.proof.ContactID == 0 {
		return ErrTokenRevoked
	}
	// A transaction may already have a repeatable-read snapshot predating
	// revocation. Use current locking reads for the final decision. They also
	// prevent a concurrent unbind, suspension or reassignment until commit.
	kg, role := m.app.KindergartenID, m.proof.Role
	if m.proof.AlbumReadOnly && (consent == nil || class != 0 || student != 0 ||
		role != domain.ClientRoleParent || consent.Role != role || consent.KindergartenID != kg ||
		consent.ActorID != m.uid || consent.IdentityID != m.proof.IdentityID ||
		consent.PolicyVersion != CurrentPrivacyPolicyVersion) {
		return ErrTokenRevoked
	}
	var row struct {
		App                   pairedApp `gorm:"embedded"`
		PeerID, OpenID, Phone string
		MemberVersion         uint64
	}
	err := tx.Raw(`SELECT c.app_id, i.open_id, c.release_version, v.fingerprint, dc.phone,
 e.credential_version, dc.auth_version member_version, e.auth_version, e.role, e.name,
 e.build_sha256, e.brand_version, e.review_ref, r.receipt_digest, peer.app_id peer_id
 FROM kindergartens k
 JOIN miniapp_pairs p ON p.kindergarten_id=k.id AND p.business_open=1
 JOIN miniapp_endpoints e ON e.kindergarten_id=k.id AND e.role=? AND e.suspended=0 AND e.verified_at IS NOT NULL
 JOIN clients c ON c.id=e.client_id AND c.scope_id=k.id AND c.role=e.role AND c.scope_kind=?
 AND c.status=? AND c.deleted_at IS NULL
 JOIN miniapp_verifications v ON v.client_id=e.client_id AND v.credential_version=e.credential_version
 JOIN miniapp_releases r ON r.client_id=e.client_id AND BINARY r.release_version=BINARY c.release_version AND r.served=1
 LEFT JOIN miniapp_endpoints pe ON pe.kindergarten_id=k.id AND pe.role<>e.role
 LEFT JOIN clients peer ON peer.id=pe.client_id AND peer.scope_id=k.id AND peer.role=pe.role
 AND peer.scope_kind=c.scope_kind AND peer.deleted_at IS NULL
 JOIN users u ON u.id=? AND u.deleted_at IS NULL
 JOIN user_identities i ON i.user_id=u.id AND BINARY i.app_id=BINARY c.app_id AND i.id=?
 JOIN dedicated_contacts dc ON dc.id=? AND dc.kindergarten_id=k.id AND dc.user_id=u.id
 AND dc.role=e.role AND dc.active=1 AND dc.confirmed=1
 WHERE k.id=? AND k.app_channel=? AND k.status=? AND k.deleted_at IS NULL FOR SHARE`,
		role, domain.ClientScopeKindergarten, domain.ClientStatusEnabled, m.uid, m.proof.IdentityID, m.proof.ContactID,
		kg, domain.AppChannelDedicated, domain.KindergartenStatusActive).Scan(&row).Error
	if err != nil {
		return ErrAuthStorageUnavailable
	}
	if row.OpenID != m.openID || row.Phone != m.phone || row.MemberVersion != m.proof.MemberVersion ||
		row.App.AuthVersion != m.proof.ApplicationVersion || row.App.ReleaseVersion != m.app.ReleaseVersion ||
		row.App.credential() != m.app.Target {
		return ErrTokenRevoked
	}
	if err := m.checkWriteAssignment(tx, class, student); err != nil {
		return err
	}
	// All required rows are now locked. Re-read the local evidence even when
	// lockGrant checked it earlier, before those locking reads could block.
	if m.pairs.keys == nil || !m.pairs.keys.DedicatedReady(m.app.Target) {
		return ErrAuthStorageUnavailable
	}
	target := issuance.Target{KindergartenID: kg, AppID: row.App.AppID, Role: role, Name: row.App.Name, PeerID: row.PeerID}
	if _, err := m.pairs.resolveReceipt(target, &row.App); err != nil {
		return ErrAuthStorageUnavailable
	}
	return nil
}

func (m miniSession) checkWriteAssignment(tx *gorm.DB, class, student uint64) error {
	kg, role := m.app.KindergartenID, m.proof.Role
	var roles []domain.UserRole
	if err := tx.Raw("SELECT role,kindergarten_id FROM user_roles WHERE user_id=? AND deleted_at IS NULL FOR SHARE", m.uid).Scan(&roles).Error; err != nil {
		return ErrAuthStorageUnavailable
	}
	local := 0
	for _, r := range roles {
		if r.KindergartenID == nil || *r.KindergartenID == 0 || r.Role != role {
			return ErrTokenRevoked
		}
		if *r.KindergartenID == kg {
			local++
		}
	}
	if local != 1 {
		return ErrTokenRevoked
	}
	switch role {
	case domain.ClientRoleParent:
		if m.proof.AlbumReadOnly {
			return m.requireRetainedAlbum(tx)
		}
		if marker, ok := tx.InstanceGet(withdrawnUnbindKey); ok {
			target, valid := marker.(withdrawnUnbind)
			if !valid || student == 0 || class == 0 || target.student != student || target.class != class {
				return ErrTokenRevoked
			}
			// The UPDATE checks the exact withdrawn relationship and class.
			// Independently lock a live assignment for this parent in this garden.
			student = 0
		}
		return requireLiveAssignment(tx, `SELECT pp.id FROM parent_profiles pp JOIN student_parents sp ON sp.user_id=pp.user_id AND sp.deleted_at IS NULL
   JOIN students st ON st.id=sp.student_id AND st.kindergarten_id=pp.kindergarten_id AND st.status=1 AND st.deleted_at IS NULL
   JOIN classes c ON c.id=st.class_id AND c.kindergarten_id=pp.kindergarten_id AND c.status=1 AND c.deleted_at IS NULL
   WHERE pp.user_id=? AND pp.kindergarten_id=? AND pp.status=1 AND pp.deleted_at IS NULL
   AND (?=0 OR (st.id=? AND c.id=?)) LIMIT 1 FOR SHARE`, m.uid, kg, student, student, class)
	case domain.ClientRoleTeacher:
		if err := requireLiveAssignment(tx, `SELECT id FROM teacher_profiles WHERE user_id=? AND kindergarten_id=? AND status=1 AND deleted_at IS NULL LIMIT 1 FOR SHARE`, m.uid, kg); err != nil {
			return err
		}
		if class == 0 {
			return nil
		}
		if err := requireLiveAssignment(tx, `SELECT ct.id FROM class_teachers ct JOIN classes c ON c.id=ct.class_id
   WHERE ct.user_id=? AND ct.class_id=? AND ct.status=1 AND ct.deleted_at IS NULL
   AND c.kindergarten_id=? AND c.status=1 AND c.deleted_at IS NULL LIMIT 1 FOR SHARE`, m.uid, class, kg); err != nil || student == 0 {
			return err
		}
		// Retaining the class does not preserve access to a child who changed classes or left.
		return requireLiveAssignment(tx, `SELECT id FROM students WHERE id=? AND kindergarten_id=?
   AND class_id=? AND status=1 AND deleted_at IS NULL LIMIT 1 FOR SHARE`, student, kg, class)
	}
	return ErrTokenRevoked
}

// A consent is the only persisted change available to a retained household.
// Re-read all siblings under lock: enrollment changes the kind of grant, and
// the last eligible child can expire between login and the insert.
func (m miniSession) requireRetainedAlbum(tx *gorm.DB) error {
	var children []domain.Student
	err := tx.Raw(`SELECT st.status, st.status_changed_at FROM parent_profiles pp
   JOIN student_parents sp ON sp.user_id=pp.user_id AND sp.deleted_at IS NULL
   JOIN students st ON st.id=sp.student_id AND st.kindergarten_id=pp.kindergarten_id AND st.deleted_at IS NULL
   JOIN classes c ON c.id=st.class_id AND c.kindergarten_id=pp.kindergarten_id AND c.deleted_at IS NULL
   WHERE pp.user_id=? AND pp.kindergarten_id=? AND pp.status=1 AND pp.deleted_at IS NULL
   ORDER BY st.id FOR SHARE`, m.uid, m.app.KindergartenID).Scan(&children).Error
	if err != nil {
		return ErrAuthStorageUnavailable
	}
	now, retained := tx.NowFunc(), false
	for i := range children {
		if children[i].Status == 1 {
			return ErrTokenRevoked
		}
		retained = retained || dedicatedAlbumAllowed(&children[i], now)
	}
	if !retained {
		return ErrTokenRevoked
	}
	return nil
}

func requireLiveAssignment(tx *gorm.DB, query string, args ...any) error {
	var id uint64
	err := tx.Raw(query, args...).Row().Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrTokenRevoked
	}
	if err != nil {
		return ErrAuthStorageUnavailable
	}
	if id == 0 {
		return ErrTokenRevoked
	}
	return nil
}
