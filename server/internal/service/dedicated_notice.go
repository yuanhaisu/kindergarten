package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

type noticeAdminKey struct{}

func withNoticeAdmin(ctx context.Context, id uint64) context.Context {
	return context.WithValue(ctx, noticeAdminKey{}, id)
}

func IsNoticeAuthorityChanged(err error) bool {
	return errors.Is(err, repository.ErrNoticeAuthorityChanged)
}

// A scheduled notice is one class publication, not an outbound WeChat message.
// Store only the digest of the actor, both application grants, exact targets
// and recipient relations. Never pick a substitute target during a retry.
type noticeProof struct {
	AdminGrant                               *noticeAdminGrant `json:",omitempty"`
	Garden, Notice, Creator, Actor           uint64
	Origin                                   string
	ParentApp, TeacherApp                    string
	ParentVersion, TeacherVersion            uint64
	Contact, MemberVersion, Identity, RoleID uint64
	ActorIdentityDigest                      string
	Targets                                  []noticeClass
	Roster                                   []noticeRecipient
}
type noticeClass struct {
	Target, Class, Assignment uint64
}
type noticeRecipient struct {
	ClassID, StudentID, LinkID, UserID, AccountID, ProfileID, RoleID uint64
	ContactID, MemberVersion, IdentityID                             uint64
	Active, Confirmed                                                bool
	IdentityDigest                                                   string
}

func (s *PairService) NoticeAuthority(ctx context.Context, tx *gorm.DB, n *domain.Notice, original repository.NoticeAuthority) (repository.NoticePermit, error) {
	a, err := s.noticeAuthority(ctx, tx, n, repository.NoticePermit{NoticeAuthority: original})
	if errors.Is(err, ErrTokenRevoked) || errors.Is(err, ErrPairForbidden) || errors.Is(err, ErrClientIdentityConflict) || errors.Is(err, gorm.ErrRecordNotFound) || errors.Is(err, repository.ErrOpaqueIdentifierConflict) {
		return repository.NoticePermit{}, repository.ErrNoticeAuthorityChanged
	}
	return a, err
}

func (s *PairService) noticeAuthority(ctx context.Context, tx *gorm.DB, n *domain.Notice, a repository.NoticePermit) (repository.NoticePermit, error) {
	if s == nil {
		return a, ErrPairUnavailable
	}
	if err := lockDedicatedGarden(tx, n.KindergartenID); err != nil {
		return a, err
	}
	pair, err := readState(tx, n.KindergartenID)
	if err != nil {
		return a, err
	}
	if a.Origin == "" {
		if m, ok := sessionFrom(ctx); ok {
			if err := m.lockGrant(tx, n.CreatorID, n.KindergartenID, domain.ClientRoleTeacher); err != nil {
				return a, err
			}
			a.Origin = domain.ClientRoleTeacher
			a.ActorID = m.uid
		} else {
			a.Origin = "admin"
			a.ActorID, _ = ctx.Value(noticeAdminKey{}).(uint64)
		}
	}
	if a.ActorID == 0 {
		return a, ErrTokenRevoked
	}
	p := noticeProof{Garden: n.KindergartenID, Notice: n.ID, Creator: n.CreatorID, Actor: a.ActorID, Origin: a.Origin}
	switch a.Origin {
	case "admin":
		if err := p.checkAdmin(tx); err != nil {
			return a, err
		}
	case domain.ClientRoleTeacher:
		ta, err := s.live(pair, domain.ClientRoleTeacher)
		if err != nil {
			return a, err
		}
		if err := p.checkTeacher(tx, ta); err != nil {
			return a, err
		}
	default:
		return a, ErrTokenRevoked
	}
	pa, err := s.noticeDestination(pair, a.Origin)
	if err != nil {
		return a, err
	}
	p.ParentApp, p.ParentVersion = pa.Target.AppID, pa.AuthVersion
	if err := p.captureClasses(tx); err != nil {
		return a, err
	}
	if err := p.captureRoster(tx); err != nil {
		return a, err
	}
	b, err := json.Marshal(p)
	if err != nil {
		return a, err
	}
	sum := sha256.Sum256(b)
	a.Proof = hex.EncodeToString(sum[:])
	a.Recheck = s.noticeReleaseCheck(pair, a.Origin)
	return a, nil
}

// The garden, actor and recipients stay locked until commit. The files behind
// the locked revision can disappear while waiting for a recipient or audit row.
// Do not re-resolve the actor or substitute a different application on retry.
func (s *PairService) noticeReleaseCheck(pair pairState, origin string) func() error {
	return func() error {
		if origin == domain.ClientRoleTeacher && !s.verified(pair.teacher) {
			return ErrPairUnavailable
		}
		// Also checks both receipts for a teacher-originated notice.
		_, err := s.noticeDestination(pair, origin)
		return err
	}
}

// Callers have checked the sender under the garden lock. Use the same
// snapshot as that check, never ResolvePeer's separate read transaction.
// Missing compatibility evidence blocks a teacher dispatch for retry.
// An admin dispatch depends only on the receiving app.
func (s *PairService) noticeDestination(pair pairState, origin string) (LiveMiniapp, error) {
	parent, err := s.live(pair, domain.ClientRoleParent)
	if err != nil {
		return LiveMiniapp{}, err
	}
	if origin == domain.ClientRoleTeacher && s.compatible(pair) != nil {
		return LiveMiniapp{}, ErrPairUnavailable
	}
	return parent, nil
}

// The assignment and the permission that authorized the scheduled action
// must still be the same. Read them with locks: readState may already have
// opened a repeatable-read snapshot before a permission was revoked.
type noticeAdminGrant struct {
	Assignment, Role, Link, Permission uint64
	AssignedAt                         string
}

func (p *noticeProof) checkAdmin(tx *gorm.DB) error {
	lock := clause.Locking{Strength: "SHARE"}
	var user domain.User
	if err := tx.Select("id").Clauses(lock).First(&user, p.Actor).Error; err != nil {
		return err
	}
	var assignments []domain.UserAdminRole
	if err := tx.Clauses(lock).Where("kindergarten_id=? AND user_id=?", p.Garden, p.Actor).Limit(2).Find(&assignments).Error; err != nil {
		return err
	}
	var role domain.UserRole
	if err := tx.Clauses(lock).Where("kindergarten_id=? AND user_id=? AND role='admin'", p.Garden, p.Actor).First(&role).Error; err != nil {
		return err
	}
	p.RoleID = role.ID
	if len(assignments) == 0 {
		if strings.TrimSpace(role.AdminRole) == "super_admin" {
			return nil
		}
		return ErrTokenRevoked
	}
	if len(assignments) != 1 {
		return ErrTokenRevoked
	}

	assignment := assignments[0]
	var grants []struct{ Link, Permission uint64 }
	err := tx.Raw(`SELECT rp.id AS link, ap.id AS permission
 FROM admin_roles r
 JOIN admin_role_permissions rp ON rp.role_id=r.id AND rp.deleted_at IS NULL
 JOIN admin_permissions ap ON ap.id=rp.permission_id AND ap.deleted_at IS NULL
 WHERE r.id=? AND r.kindergarten_id=? AND r.deleted_at IS NULL
 AND (BINARY ap.code='notice:manage' OR BINARY ap.code='*') FOR SHARE`,
		assignment.AdminRoleID, p.Garden).Scan(&grants).Error
	if err != nil {
		return err
	}
	if len(grants) != 1 {
		return ErrTokenRevoked
	}
	p.AdminGrant = &noticeAdminGrant{
		Assignment: assignment.ID, Role: assignment.AdminRoleID,
		Link: grants[0].Link, Permission: grants[0].Permission,
		AssignedAt: assignment.UpdatedAt.Format("2006-01-02 15:04:05.000"),
	}
	return nil
}

func (p *noticeProof) checkTeacher(tx *gorm.DB, app LiveMiniapp) error {
	if p.Actor != p.Creator {
		return ErrTokenRevoked
	}
	p.TeacherApp, p.TeacherVersion = app.Target.AppID, app.AuthVersion
	// Session and request proofs are not serialized in the queue.
	var who struct {
		RoleID, IdentityID uint64
		Digest             string
	}
	if err := tx.Raw(`SELECT r.id role_id,i.id identity_id,SHA2(i.open_id,256) digest
 FROM user_roles r JOIN users u ON u.id=r.user_id AND u.deleted_at IS NULL
 JOIN user_identities i ON i.user_id=u.id AND BINARY i.app_id=BINARY ? AND i.open_id<>''
 WHERE r.kindergarten_id=? AND r.role='teacher' AND r.user_id=? AND r.deleted_at IS NULL FOR SHARE`,
		app.Target.AppID, p.Garden, p.Actor).Scan(&who).Error; err != nil {
		return err
	}
	if who.RoleID == 0 || who.IdentityID == 0 {
		return ErrTokenRevoked
	}
	c, err := activeAssignment(tx, p.Actor, p.Garden, domain.ClientRoleTeacher)
	if err != nil {
		return err
	}
	p.Contact, p.MemberVersion, p.Identity, p.RoleID, p.ActorIdentityDigest = c.ID, c.AuthVersion, who.IdentityID, who.RoleID, who.Digest
	return nil
}

func (p *noticeProof) captureClasses(tx *gorm.DB) error {
	if err := tx.Raw(`SELECT t.id target, c.id class, ct.id assignment
 FROM notice_targets t
 LEFT JOIN classes c ON c.id=t.class_id AND c.kindergarten_id=t.kindergarten_id
 AND c.kindergarten_id=? AND c.status=1 AND c.deleted_at IS NULL
 LEFT JOIN class_teachers ct ON ct.class_id=c.id AND ct.user_id=? AND ct.status=1 AND ct.deleted_at IS NULL AND ?='teacher'
 WHERE t.notice_id=? AND t.deleted_at IS NULL ORDER BY t.id FOR SHARE`, p.Garden, p.Actor, p.Origin, p.Notice).Scan(&p.Targets).Error; err != nil {
		return err
	}
	if len(p.Targets) == 0 {
		return ErrTokenRevoked
	}
	for _, target := range p.Targets {
		if target.Class == 0 || p.Origin == domain.ClientRoleTeacher && target.Assignment == 0 {
			return ErrTokenRevoked
		}
	}
	return nil
}

// Include unbound families in the snapshot with an empty grant. Signing in
// with a new identity must never make an old dispatch target that new account.
// Match assignmentContact on the actual account, not the phone. A conflicting
// role clears RoleID, changing the proof and excluding that user from reminders.
// Valid rosters keep their original proof format.
func (p *noticeProof) captureRoster(tx *gorm.DB) error {
	return tx.Raw(`SELECT t.class_id,st.id student_id,sp.id link_id,sp.user_id,u.id account_id,pp.id profile_id,
 ur.id role_id,dc.id contact_id,dc.auth_version member_version,dc.active,dc.confirmed,
 i.id identity_id,SHA2(i.open_id,256) identity_digest
 FROM notice_targets t
 JOIN students st ON st.kindergarten_id=t.kindergarten_id AND st.class_id=t.class_id AND st.status=1 AND st.deleted_at IS NULL
 JOIN student_parents sp ON sp.student_id=st.id AND sp.deleted_at IS NULL
 LEFT JOIN users u ON u.id=sp.user_id AND u.deleted_at IS NULL
 LEFT JOIN parent_profiles pp ON pp.user_id=u.id AND pp.kindergarten_id=t.kindergarten_id AND pp.status=1 AND pp.deleted_at IS NULL
 LEFT JOIN user_roles ur ON ur.user_id=u.id AND ur.kindergarten_id=t.kindergarten_id AND BINARY ur.role='parent' AND ur.deleted_at IS NULL
 AND NOT EXISTS (SELECT 1 FROM user_roles other_role
   WHERE other_role.user_id=ur.user_id AND other_role.deleted_at IS NULL
   AND (BINARY other_role.role<>'parent' OR COALESCE(other_role.kindergarten_id,0)=0
     OR (other_role.kindergarten_id=ur.kindergarten_id AND other_role.id<>ur.id)) FOR SHARE)
 LEFT JOIN dedicated_contacts dc ON dc.user_id=u.id AND dc.kindergarten_id=t.kindergarten_id AND dc.role='parent'
 LEFT JOIN user_identities i ON i.user_id=u.id AND BINARY i.app_id=BINARY ? AND i.open_id<>''
 WHERE t.kindergarten_id=? AND t.notice_id=? AND t.deleted_at IS NULL
 ORDER BY t.id,st.id,sp.id,ur.id,dc.id,i.id FOR SHARE`, p.ParentApp, p.Garden, p.Notice).Scan(&p.Roster).Error
}

type reminderGrant struct {
	*noticeProof
	confirm func() error
}

// Recheck the sending teacher and the receiving app under the same garden
// lock as suspension. Reminders only reach active, already-bound caregivers.
func lockReminder(ctx context.Context, tx *gorm.DB, tc *TeacherPortalContext, noticeID uint64) (*reminderGrant, error) {
	m, ok := sessionFrom(ctx)
	if !ok {
		var kg domain.Kindergarten
		if err := tx.Select("app_channel").Clauses(clause.Locking{Strength: "SHARE"}).First(&kg, tc.KindergartenID).Error; err != nil {
			return nil, err
		}
		if kg.AppChannel != domain.AppChannelShared {
			return nil, ErrTeacherForbidden
		}
		return nil, nil
	}
	if err := m.lockGrant(tx, tc.UserID, tc.KindergartenID, domain.ClientRoleTeacher); err != nil {
		return nil, err
	}
	pair, err := readState(tx, tc.KindergartenID)
	if err != nil {
		return nil, err
	}
	pa, err := m.pairs.noticeDestination(pair, domain.ClientRoleTeacher)
	if err != nil {
		return nil, err
	}
	return &reminderGrant{
		noticeProof: &noticeProof{Garden: tc.KindergartenID, Notice: noticeID, Actor: tc.UserID, Origin: domain.ClientRoleTeacher, ParentApp: pa.Target.AppID},
		confirm:     m.pairs.noticeReleaseCheck(pair, domain.ClientRoleTeacher),
	}, nil
}

func (p *noticeProof) reminderRecipients(tx *gorm.DB) ([]repository.NoticeRecipientChild, error) {
	if err := p.captureClasses(tx); err != nil {
		return nil, err
	}
	if err := p.captureRoster(tx); err != nil {
		return nil, err
	}
	out := make([]repository.NoticeRecipientChild, 0, len(p.Roster))
	for _, v := range p.Roster {
		if v.UserID == 0 || v.AccountID == 0 || v.ProfileID == 0 || v.RoleID == 0 || !v.Active || !v.Confirmed ||
			v.MemberVersion == 0 || v.ContactID == 0 || v.IdentityID == 0 || v.IdentityDigest == "" {
			continue
		}
		out = append(out, repository.NoticeRecipientChild{UserID: v.UserID, StudentID: v.StudentID})
	}
	return out, nil
}
