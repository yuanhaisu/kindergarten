package service

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

// ContactState is the only additional roster metadata exposed to administrators.
// An absent record in a dedicated kindergarten is never a global phone fallback.
type ContactState struct {
	Confirmed   bool   `json:"confirmed"`
	AuthVersion uint64 `json:"auth_version"`
}

var (
	ErrDedicatedContactReview  = errors.New("DEDICATED_CONTACT_REVIEW_REQUIRED")
	ErrDedicatedContactChanged = errors.New("DEDICATED_CONTACT_CHANGED")
	ErrDedicatedContactInvalid = errors.New("DEDICATED_CONTACT_INVALID")
)

func isContactError(err error) bool {
	return errors.Is(err, ErrDedicatedContactReview) || errors.Is(err, ErrDedicatedContactChanged) ||
		errors.Is(err, ErrDedicatedContactInvalid) || errors.Is(err, ErrSupportIdentityRemains) || errors.Is(err, ErrSupportPhoneConflict)
}

type contactRoster map[uint64]domain.DedicatedContact

// A reviewer must never receive old links with the replacement version.
// Construct every reader (including GORM preloads) from the same read-only
// transaction, independently of the server's default isolation level.
type rosterReader struct {
	db       *gorm.DB
	users    *repository.UserRepo
	roles    *repository.UserRoleRepo
	parents  *repository.ParentRepo
	teachers *repository.TeacherRepo
}

func readRosterSnapshot(ctx context.Context, db *gorm.DB, read func(rosterReader) error) error {
	return db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return read(rosterReader{
			db: tx, users: repository.NewUserRepo(tx), roles: repository.NewUserRoleRepo(tx),
			parents: repository.NewParentRepo(tx), teachers: repository.NewTeacherRepo(tx),
		})
	}, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
}

type rosterListProfile struct {
	UserID   uint64
	Status   int8
	JoinDate time.Time
}

func (s rosterReader) listProfiles(ctx context.Context, kgID uint64, role string, ids []uint64) (map[uint64]rosterListProfile, error) {
	query := s.db.WithContext(ctx).Where("kindergarten_id = ? AND user_id IN ?", kgID, ids)
	switch role {
	case domain.ClientRoleParent:
		query = query.Model(&domain.ParentProfile{}).Select("user_id", "status")
	case domain.ClientRoleTeacher:
		query = query.Model(&domain.TeacherProfile{}).Select("user_id", "status", "join_date")
	default:
		return nil, fmt.Errorf("unsupported roster list role %q", role)
	}
	var rows []rosterListProfile
	if err := query.Order("id ASC").Find(&rows).Error; err != nil {
		return nil, err
	}
	profiles := make(map[uint64]rosterListProfile, len(rows))
	for _, row := range rows {
		// FindProfile uses First. Preserve its lowest-ID row if older data has duplicates.
		if _, exists := profiles[row.UserID]; !exists {
			profiles[row.UserID] = row
		}
	}
	return profiles, nil
}

func (s rosterReader) listUsers(ctx context.Context, ids []uint64) map[uint64]*domain.User {
	users := make(map[uint64]*domain.User, len(ids))
	var rows []domain.User
	err := s.db.WithContext(ctx).Select("id", "phone", "created_at").Where("id IN ?", ids).Find(&rows).Error
	if err == nil {
		for i := range rows {
			users[rows[i].ID] = &rows[i]
		}
		return users
	}

	// A failed user read previously skipped just that user. Retry each row on
	// the same snapshot to keep successfully read members in the response.
	for _, id := range ids {
		if user, err := s.users.FindByID(ctx, id); err == nil && user != nil {
			users[id] = user
		}
	}
	return users
}

func (r contactRoster) forUser(u *domain.User) (string, *ContactState) {
	if r == nil {
		return u.Phone, nil
	}
	c := r[u.ID]
	return c.Phone, &ContactState{Confirmed: c.Active && c.Confirmed, AuthVersion: c.AuthVersion}
}

// Admin reads must scope display fields as well as the roster phone.
// The portal uses its own authorization and contact rules below.
type adminRoster struct {
	contacts contactRoster
	displays map[uint64]repository.RosterDisplay
}

func (r adminRoster) forUser(u *domain.User) (repository.RosterDisplay, string, *ContactState) {
	phone, state := r.contacts.forUser(u)
	return r.displays[u.ID], phone, state
}

// Older editors echo the complete form. Compare that echo with the garden
// label, and require current, unique local ownership for any account change.
func rosterEditDisplay(ctx context.Context, tx *gorm.DB, actor SupportActor, uid uint64) (repository.RosterDisplay, bool, error) {
	display, writable, err := repository.LockRosterEdit(ctx, tx, actor.KindergartenID, uid, actor.memberRole())
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return repository.RosterDisplay{}, false, ErrDedicatedContactReview
	}
	return display, writable, err
}

func loadRoster(ctx context.Context, db *gorm.DB, kgID uint64, role string, ids []uint64) (adminRoster, error) {
	contacts, err := loadRosterContacts(ctx, db, kgID, role, ids)
	if err != nil {
		return adminRoster{}, err
	}
	displays, err := repository.LoadRosterDisplays(ctx, db, kgID, role, ids)
	return adminRoster{contacts: contacts, displays: displays}, err
}

func loadRosterContacts(ctx context.Context, db *gorm.DB, kgID uint64, role string, ids []uint64) (contactRoster, error) {
	kg, err := contactGarden(db.WithContext(ctx), kgID, false)
	if err != nil || kg.AppChannel == domain.AppChannelShared {
		return nil, err
	}
	repo := repository.NewDedicatedContactRepo(db)
	contacts, err := repo.Members(ctx, kgID, role, ids)
	if err != nil {
		return nil, err
	}
	var missing []uint64
	for _, id := range ids {
		if _, ok := contacts[id]; !ok {
			missing = append(missing, id)
		}
	}
	versions, err := repo.ReviewVersions(ctx, kgID, role, missing)
	if err != nil {
		return nil, err
	}
	for id, version := range versions {
		contacts[id] = domain.DedicatedContact{AuthVersion: version}
	}
	return contacts, nil
}

// A portal may display a masked number only for a currently authorized
// member. Unlike the admin roster, it must not include pending corrections,
// unreviewed legacy accounts, disabled profiles or removed roles.
func loadPortalRoster(ctx context.Context, db *gorm.DB, kgID uint64, role string, ids []uint64) (contactRoster, error) {
	kg, err := contactGarden(db.WithContext(ctx), kgID, false)
	if err != nil {
		return nil, err
	}
	if m, dedicated := sessionFrom(ctx); dedicated && (m.app.KindergartenID != kgID || kg.AppChannel != domain.AppChannelDedicated) {
		return nil, ErrTokenRevoked
	}
	if kg.AppChannel == domain.AppChannelShared {
		return nil, nil
	}
	roster := make(contactRoster, len(ids))
	if len(ids) == 0 {
		return roster, nil
	}
	var profiles string
	switch role {
	case domain.ClientRoleTeacher:
		profiles = "teacher_profiles"
	case domain.ClientRoleParent:
		profiles = "parent_profiles"
	default:
		return nil, ErrDedicatedContactReview
	}
	var contacts []domain.DedicatedContact
	err = db.WithContext(ctx).Table("dedicated_contacts dc").
		Select("dc.user_id,dc.phone,dc.active,dc.confirmed").
		Joins("JOIN user_roles r ON r.user_id=dc.user_id AND r.kindergarten_id=dc.kindergarten_id AND r.role=dc.role AND r.deleted_at IS NULL").
		Joins("JOIN "+profiles+" p ON p.user_id=dc.user_id AND p.kindergarten_id=dc.kindergarten_id AND p.status=1 AND p.deleted_at IS NULL").
		Where("dc.kindergarten_id=? AND dc.role=? AND dc.user_id IN ? AND dc.active=1 AND dc.confirmed=1", kgID, role, ids).Scan(&contacts).Error
	if err != nil {
		return nil, err
	}
	for _, c := range contacts {
		roster[c.UserID] = c
	}
	return roster, nil
}

func (r contactRoster) maskedForPortal(user *domain.User) string {
	phone, state := r.forUser(user)
	if state != nil && !state.Confirmed {
		return ""
	}
	return maskPhone(phone)
}

// All writers take the same garden lock before checking availability and history.
// This also serializes against manual enrollment and the per-garden student import.
func contactGarden(db *gorm.DB, id uint64, lock bool) (*domain.Kindergarten, error) {
	if id == 0 {
		return nil, errors.New("NO_KINDERGARTEN")
	}
	if lock {
		db = db.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	var kg domain.Kindergarten
	err := db.First(&kg, id).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, errors.New("KINDERGARTEN_NOT_FOUND")
	}
	if err != nil {
		return nil, err
	}
	if kg.AppChannel != domain.AppChannelShared && kg.AppChannel != domain.AppChannelDedicated {
		return nil, ErrDedicatedContactReview
	}
	return &kg, nil
}

// A previous dedicated number can be reassigned only after an explicit review.
// Legacy accounts with no dedicated contact must be reviewed in place, never merged.
func contactHistory(tx *gorm.DB, kgID uint64, role, phone string, except uint64) (bool, error) {
	var matches []struct {
		Phone   string
		Deleted bool
	}
	// A preflight query in an outer transaction can predate a membership
	// or phone change. Compare the current unconverted roster under lock.
	err := tx.Table("users u").Clauses(clause.Locking{Strength: "SHARE"}).
		Select("u.phone, u.deleted_at IS NOT NULL OR r.deleted_at IS NOT NULL AS deleted").
		Joins("JOIN user_roles r ON r.user_id=u.id AND r.kindergarten_id=? AND r.role=?", kgID, role).
		Joins("LEFT JOIN dedicated_contacts dc ON dc.kindergarten_id=r.kindergarten_id AND dc.role=r.role AND dc.user_id=r.user_id").
		Where("u.phone<>'' AND u.id<>? AND dc.id IS NULL", except).
		Scan(&matches).Error
	if err != nil {
		return false, err
	}
	// Legacy global phones can include an international prefix or separators.
	// Only compare the normalized value for unconverted members of this roster.
	seen := false
	for _, m := range matches {
		if domain.NormalizeDedicatedPhone(m.Phone) != phone {
			continue
		}
		seen = true
		if !m.Deleted {
			return false, ErrDedicatedContactReview
		}
	}
	if seen {
		return true, nil
	}
	return repository.NewDedicatedContactRepo(tx).PhoneSeen(tx.Statement.Context, kgID, role, phone)
}

func duplicateRosterPhone(role string) error {
	if role == domain.ClientRoleTeacher {
		return errors.New("DUPLICATE_TEACHER_PHONE")
	}
	return errors.New("DUPLICATE_PARENT_PHONE")
}

// resolveRosterUser is shared by manual enrollment and student imports. An
// existing global login is deliberately not looked up for dedicated members.
func resolveRosterUser(ctx context.Context, tx *gorm.DB, kg *domain.Kindergarten, role, phone string, defaults repository.UserProfileDefaults, viaStudent bool, existingID uint64) (*domain.User, *domain.DedicatedContact, error) {
	if kg.AppChannel == domain.AppChannelShared {
		u, created, err := repository.NewUserRepo(tx).FindOrCreateByPhone(ctx, phone, defaults)
		if err != nil {
			return nil, nil, err
		}
		if !created {
			// A previous lookup may have used an old repeatable-read snapshot.
			// Confirm the very same number under a current lock before assigning
			// any role or child, including spreadsheet and shared-account paths.
			current, err := lockUser(tx, u.ID, ErrSupportPhoneConflict)
			if err != nil {
				return nil, nil, err
			}
			if current.Phone != strings.TrimSpace(phone) {
				return nil, nil, ErrSupportPhoneConflict
			}
			u = current
		}
		if !created && !viaStudent {
			var count int64
			err := tx.Model(&domain.UserRole{}).Where("kindergarten_id=? AND role=? AND user_id=?", kg.ID, role, u.ID).Count(&count).Error
			if err != nil {
				return nil, nil, err
			}
			if count != 0 {
				return nil, nil, duplicateRosterPhone(role)
			}
		}
		return u, nil, nil
	}
	if kg.AppChannel != domain.AppChannelDedicated {
		return nil, nil, ErrDedicatedContactReview
	}
	phone = domain.NormalizeDedicatedPhone(phone)
	if phone == "" {
		return nil, nil, errors.New("INVALID_PHONE")
	}
	repo := repository.NewDedicatedContactRepo(tx)
	c, err := repo.FindByPhone(ctx, kg.ID, role, phone, true)
	if err != nil {
		return nil, nil, err
	}
	if c != nil {
		if !viaStudent {
			return nil, nil, duplicateRosterPhone(role)
		}
		if role != domain.ClientRoleParent || existingID == 0 || existingID != c.UserID || !c.Confirmed {
			return nil, nil, ErrDedicatedContactReview
		}
		u, err := lockRosterMember(tx, kg.ID, role, existingID, true)
		if err != nil {
			return nil, nil, err
		}
		return u, nil, nil
	}
	if existingID != 0 {
		return nil, nil, ErrDedicatedContactReview
	}
	seen, err := contactHistory(tx, kg.ID, role, phone, 0)
	if err != nil {
		return nil, nil, err
	}
	u := &domain.User{Nickname: defaults.Nickname, Gender: defaults.Gender, IDCardNumber: defaults.IDCardNumber}
	if err := tx.Create(u).Error; err != nil {
		return nil, nil, err
	}
	c = &domain.DedicatedContact{KindergartenID: kg.ID, Role: role, Phone: phone, UserID: u.ID, Active: true, Confirmed: !seen}
	if err := repo.Store(ctx, c); err != nil {
		if errors.Is(err, repository.ErrContactConflict) {
			return nil, nil, duplicateRosterPhone(role)
		}
		return nil, nil, err
	}
	return u, c, nil
}

func contactAudit(ctx context.Context, tx *gorm.DB, actor SupportActor, role string, uid uint64, action, detail string) error {
	if actor.AdminUserID == 0 || actor.KindergartenID == 0 {
		return ErrSupportKindergartenRequired
	}
	return repository.NewOperationLogRepo(tx).Create(ctx, &domain.OperationLog{
		KindergartenID: actor.KindergartenID, UserID: actor.AdminUserID, Module: role + "s",
		Action: action, TargetType: role, TargetID: uid, Detail: detail, IP: actor.IP, UserAgent: truncateUAParent(actor.UserAgent),
	})
}

func registrationAudit(ctx context.Context, tx *gorm.DB, kg, admin uint64, ip, ua string, c *domain.DedicatedContact) error {
	if c == nil {
		return nil
	}
	actor := SupportActor{Kind: SupportActorAdmin, AdminUserID: admin, KindergartenID: kg, IP: ip, UserAgent: ua}
	return contactAudit(ctx, tx, actor, c.Role, c.UserID, "register_contact", fmt.Sprintf("confirmed=%t version=%d", c.Confirmed, c.AuthVersion))
}

// lockRosterMember checks the actual local role and rejects mixed historical
// identities before creating a new grant. The same role in another garden is valid.
func lockRosterMember(tx *gorm.DB, kg uint64, role string, uid uint64, grant bool) (*domain.User, error) {
	var u domain.User
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&u, uid).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrSupportUserNotFound
	}
	if err != nil {
		return nil, err
	}
	var roles []domain.UserRole
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("user_id=?", uid).Find(&roles).Error; err != nil {
		return nil, err
	}
	local := 0
	mixed := false
	for _, r := range roles {
		if r.Role != role {
			mixed = true
			continue
		}
		if r.KindergartenID != nil && *r.KindergartenID == kg {
			local++
		}
	}
	if local == 0 {
		return nil, ErrSupportUserNotFound
	}
	if !grant {
		return &u, nil
	}
	if local != 1 || mixed {
		return nil, ErrDedicatedContactReview
	}
	var profile any
	switch role {
	case domain.ClientRoleParent:
		profile = &domain.ParentProfile{}
	case domain.ClientRoleTeacher:
		profile = &domain.TeacherProfile{}
	default:
		return nil, ErrSupportUserNotFound
	}
	err = tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("user_id=? AND kindergarten_id=? AND status=1", uid, kg).Take(profile).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrDedicatedContactReview
	}
	if err != nil {
		return nil, err
	}
	return &u, nil
}
