package service

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/pkg/pagination"
	"kindergarten-server/pkg/redact"
)

type ParentService struct {
	db       *gorm.DB
	parents  *repository.ParentRepo
	students *repository.StudentRepo
	users    *repository.UserRepo
	roles    *repository.UserRoleRepo
	kg       *repository.KindergartenRepo
	oplog    *repository.OperationLogRepo
}

func NewParentService(
	db *gorm.DB,
	parents *repository.ParentRepo,
	students *repository.StudentRepo,
	users *repository.UserRepo,
	roles *repository.UserRoleRepo,
	kg *repository.KindergartenRepo,
	oplog *repository.OperationLogRepo,
) *ParentService {
	return &ParentService{
		db: db, parents: parents, students: students, users: users, roles: roles, kg: kg, oplog: oplog,
	}
}

func (s *ParentService) logOp(ctx context.Context, kindergartenID, userID uint64, module, action, targetType string, targetID uint64, detail, ip, ua string) {
	_ = s.oplog.Create(ctx, &domain.OperationLog{
		KindergartenID: kindergartenID,
		UserID:         userID,
		Module:         module,
		Action:         action,
		TargetType:     targetType,
		TargetID:       targetID,
		Detail:         detail,
		IP:             ip,
		UserAgent:      truncateUAParent(ua),
	})
}

func truncateUAParent(ua string) string {
	if utf8.RuneCountInString(ua) <= 300 {
		return ua
	}
	return string([]rune(ua)[:300])
}

var phoneReParent = regexp.MustCompile(`^1[3-9]\d{9}$`)

func parentStatusLabel(st int8) string {
	if st == 2 {
		return "禁用"
	}
	return "正常"
}

func parseParentRelation(s string) (domain.ParentRelation, error) {
	pr := domain.ParentRelation(strings.TrimSpace(s))
	switch pr {
	case domain.RelationFather, domain.RelationMother, domain.RelationGrandfather, domain.RelationGrandmother, domain.RelationOther:
		return pr, nil
	default:
		return "", fmt.Errorf("INVALID_RELATION")
	}
}

type parentChildBrief struct {
	StudentID     uint64 `json:"student_id"`
	StudentName   string `json:"student_name"`
	ClassName     string `json:"class_name"`
	Relation      string `json:"relation"`
	RelationLabel string `json:"relation_label"`
}

type parentListItem struct {
	Contact     *ContactState      `json:"contact,omitempty"`
	ID          uint64             `json:"id"`
	Nickname    string             `json:"nickname"`
	Avatar      string             `json:"avatar"`
	Phone       string             `json:"phone"`
	Gender      int                `json:"gender"`
	Children    []parentChildBrief `json:"children"`
	Status      int8               `json:"status"`
	StatusLabel string             `json:"status_label"`
	CreatedAt   string             `json:"created_at"`
}

func (s *ParentService) ListParents(
	ctx context.Context,
	kindergartenID uint64,
	q pagination.Query,
	classID *uint64,
	canManage bool,
) (rows []parentListItem, total int64, page, size int, err error) {
	err = readRosterSnapshot(ctx, s.db, func(r rosterReader) error {
		rows, total, page, size, err = r.listParents(ctx, kindergartenID, q, classID, canManage)
		return err
	})
	return
}

func (s rosterReader) listParents(
	ctx context.Context, kindergartenID uint64, q pagination.Query, classID *uint64, canManage bool,
) ([]parentListItem, int64, int, int, error) {
	if kindergartenID == 0 {
		return nil, 0, 0, 0, fmt.Errorf("NO_KINDERGARTEN")
	}
	q.Normalize()
	ids, total, err := s.parents.ListParentUserIDs(ctx, kindergartenID, q.Keyword, classID, canManage, q.Offset(), q.PageSize)
	if err != nil {
		return nil, 0, 0, 0, err
	}
	if len(ids) == 0 {
		return []parentListItem{}, total, q.Page, q.PageSize, nil
	}
	roster, err := loadRoster(ctx, s.db, kindergartenID, "parent", ids)
	if err != nil {
		return nil, 0, 0, 0, err
	}
	profiles := make(map[uint64]*domain.ParentProfile, len(ids))
	for _, uid := range ids {
		p, err := s.parents.FindProfile(ctx, kindergartenID, uid)
		if err != nil {
			return nil, 0, 0, 0, err
		}
		if p != nil {
			profiles[uid] = p
		}
	}
	spRows, err := s.parents.ListStudentParentsForUsersInKindergarten(ctx, kindergartenID, ids)
	if err != nil {
		return nil, 0, 0, 0, err
	}
	byUser := make(map[uint64][]domain.StudentParent)
	for _, sp := range spRows {
		byUser[sp.UserID] = append(byUser[sp.UserID], sp)
	}
	out := make([]parentListItem, 0, len(ids))
	for _, uid := range ids {
		u, err := s.users.FindByID(ctx, uid)
		if err != nil || u == nil {
			continue
		}
		prof := profiles[uid]
		st := int8(1)
		if prof != nil {
			st = prof.Status
		}
		children := make([]parentChildBrief, 0)
		for _, sp := range byUser[uid] {
			sn, cn := "", ""
			if sp.Student != nil {
				sn = sp.Student.Name
				if sp.Student.Class != nil {
					cn = sp.Student.Class.Name
				}
			}
			children = append(children, parentChildBrief{
				StudentID: sp.StudentID, StudentName: sn, ClassName: cn,
				Relation: string(sp.Relation), RelationLabel: relationLabel(sp.Relation),
			})
		}
		display, phone, contact := roster.forUser(u)
		if !canManage {
			contact = nil
		}
		out = append(out, parentListItem{
			Contact: contact,
			ID:      uid, Nickname: display.Nickname, Avatar: display.Avatar, Phone: maskPhone(phone),
			Gender: display.Gender, Children: children, Status: st, StatusLabel: parentStatusLabel(st),
			CreatedAt: u.CreatedAt.UTC().Format(time.RFC3339),
		})
	}
	return out, total, q.Page, q.PageSize, nil
}

type parentDetailChild struct {
	StudentID     uint64 `json:"student_id"`
	StudentName   string `json:"student_name"`
	StudentAvatar string `json:"student_avatar"`
	ClassID       uint64 `json:"class_id"`
	ClassName     string `json:"class_name"`
	Relation      string `json:"relation"`
	RelationLabel string `json:"relation_label"`
	IsPrimary     bool   `json:"is_primary"`
}

type parentDetailResp struct {
	Contact     *ContactState       `json:"contact,omitempty"`
	ID          uint64              `json:"id"`
	Nickname    string              `json:"nickname"`
	RealName    string              `json:"real_name"`
	Avatar      string              `json:"avatar"`
	Phone       string              `json:"phone"`
	Gender      int                 `json:"gender"`
	Children    []parentDetailChild `json:"children"`
	Status      int8                `json:"status"`
	StatusLabel string              `json:"status_label"`
	LastLoginAt string              `json:"last_login_at"`
	CreatedAt   string              `json:"created_at"`
}

func (s *ParentService) GetParent(ctx context.Context, kindergartenID, parentUserID uint64) (detail *parentDetailResp, err error) {
	err = readRosterSnapshot(ctx, s.db, func(r rosterReader) error {
		detail, err = r.getParent(ctx, kindergartenID, parentUserID)
		return err
	})
	return
}

func (s rosterReader) getParent(ctx context.Context, kindergartenID, parentUserID uint64) (*parentDetailResp, error) {
	if kindergartenID == 0 {
		return nil, fmt.Errorf("NO_KINDERGARTEN")
	}
	ur, err := s.roles.FindParentInKindergarten(ctx, parentUserID, kindergartenID)
	if err != nil {
		return nil, err
	}
	if ur == nil {
		return nil, fmt.Errorf("NOT_FOUND")
	}
	prof, err := s.parents.FindProfile(ctx, kindergartenID, parentUserID)
	if err != nil {
		return nil, err
	}
	if prof == nil {
		return nil, fmt.Errorf("NOT_FOUND")
	}
	u, err := s.users.FindByID(ctx, parentUserID)
	if err != nil || u == nil {
		return nil, fmt.Errorf("NOT_FOUND")
	}
	spRows, err := s.parents.ListStudentParentsForUsersInKindergarten(ctx, kindergartenID, []uint64{parentUserID})
	if err != nil {
		return nil, err
	}
	children := make([]parentDetailChild, 0, len(spRows))
	for _, sp := range spRows {
		dc := parentDetailChild{
			StudentID: sp.StudentID, Relation: string(sp.Relation), RelationLabel: relationLabel(sp.Relation),
			IsPrimary: sp.IsPrimary,
		}
		if sp.Student != nil {
			dc.StudentName = sp.Student.Name
			dc.StudentAvatar = sp.Student.Avatar
			dc.ClassID = sp.Student.ClassID
			if sp.Student.Class != nil {
				dc.ClassName = sp.Student.Class.Name
			}
		}
		children = append(children, dc)
	}
	lastLogin := ""
	if prof.LastLoginAt != nil && !prof.LastLoginAt.IsZero() {
		lastLogin = prof.LastLoginAt.UTC().Format(time.RFC3339)
	}
	roster, err := loadRoster(ctx, s.db, kindergartenID, "parent", []uint64{parentUserID})
	if err != nil {
		return nil, err
	}
	display, phone, contact := roster.forUser(u)
	return &parentDetailResp{
		Contact: contact,
		ID:      parentUserID, Nickname: display.Nickname, RealName: prof.RealName, Avatar: display.Avatar,
		Phone: phone, Gender: display.Gender, Children: children,
		Status: prof.Status, StatusLabel: parentStatusLabel(prof.Status),
		LastLoginAt: lastLogin, CreatedAt: u.CreatedAt.UTC().Format(time.RFC3339),
	}, nil
}

type studentBindingItem struct {
	ClassID   uint64 `json:"class_id,omitempty"`
	StudentID uint64 `json:"student_id" binding:"required"`
	Relation  string `json:"relation" binding:"required"`
	IsPrimary bool   `json:"is_primary"`
}

type CreateParentReq struct {
	RealName        string               `json:"real_name" binding:"required"`
	Nickname        string               `json:"nickname" binding:"required"`
	Phone           string               `json:"phone" binding:"required"`
	Gender          int                  `json:"gender"`
	StudentBindings []studentBindingItem `json:"student_bindings" binding:"required,min=1,dive"`
}

type createParentResp struct {
	ID        uint64 `json:"id"`
	CreatedAt string `json:"created_at"`
}

func (s *ParentService) buildStudentParentRows(
	ctx context.Context, tx *gorm.DB,
	kindergartenID, userID uint64,
	bindings []studentBindingItem,
) ([]domain.StudentParent, error) {
	if len(bindings) == 0 {
		return nil, fmt.Errorf("STUDENT_BINDINGS_REQUIRED")
	}
	out := make([]domain.StudentParent, 0, len(bindings))
	seen := make(map[uint64]struct{})
	for _, b := range bindings {
		if _, dup := seen[b.StudentID]; dup {
			return nil, fmt.Errorf("DUPLICATE_STUDENT_IN_BINDINGS")
		}
		seen[b.StudentID] = struct{}{}
		if _, err := parseParentRelation(b.Relation); err != nil {
			return nil, err
		}
		st, err := repository.NewStudentRepo(tx).FindByID(ctx, kindergartenID, b.StudentID)
		if err != nil {
			return nil, err
		}
		if st == nil {
			return nil, fmt.Errorf("STUDENT_NOT_FOUND")
		}
		rel, _ := parseParentRelation(b.Relation)
		out = append(out, domain.StudentParent{
			StudentID: b.StudentID,
			UserID:    userID,
			Relation:  rel,
			IsPrimary: b.IsPrimary,
		})
	}
	return out, nil
}

func (s *ParentService) CreateParent(
	ctx context.Context,
	kindergartenID, adminUserID uint64,
	req CreateParentReq,
	ip, ua string,
) (*createParentResp, error) {
	if kindergartenID == 0 {
		return nil, fmt.Errorf("NO_KINDERGARTEN")
	}
	if domain.NormalizeDedicatedPhone(req.Phone) == "" {
		return nil, fmt.Errorf("INVALID_PHONE")
	}
	var parentID uint64
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		kg, err := contactGarden(tx, kindergartenID, true)
		if err != nil {
			return err
		}
		if kg.AppChannel == domain.AppChannelShared && !phoneReParent.MatchString(req.Phone) {
			return fmt.Errorf("INVALID_PHONE")
		}
		u, contact, err := resolveRosterUser(ctx, tx, kg, "parent", req.Phone, repository.UserProfileDefaults{Nickname: strings.TrimSpace(req.Nickname), Gender: req.Gender}, false, 0)
		if err != nil {
			return err
		}
		if contact != nil {
			req.Phone = contact.Phone
		}
		parentID = u.ID
		rows, err := s.buildStudentParentRows(ctx, tx, kindergartenID, parentID, req.StudentBindings)
		if err != nil {
			return err
		}
		kid := kindergartenID
		nur := &domain.UserRole{
			UserID:           parentID,
			Role:             "parent",
			KindergartenID:   &kid,
			KindergartenName: kg.Name,
		}
		if err := tx.Create(nur).Error; err != nil {
			return err
		}
		prof := &domain.ParentProfile{
			UserID: parentID, KindergartenID: kindergartenID,
			RealName: strings.TrimSpace(req.RealName), Status: 1,
		}
		if err := tx.Create(prof).Error; err != nil {
			return err
		}
		for i := range rows {
			rows[i].ID = 0
			if err := tx.Create(&rows[i]).Error; err != nil {
				return err
			}
		}
		return registrationAudit(ctx, tx, kindergartenID, adminUserID, ip, ua, contact)
	})
	if err != nil {
		return nil, err
	}
	s.logOp(ctx, kindergartenID, adminUserID, "parents", "create", "parent", parentID,
		fmt.Sprintf(`{"phone":%q,"nickname":%q}`, redact.Phone(req.Phone), redact.Name(req.Nickname)), ip, ua)
	u2, err := s.users.FindByID(ctx, parentID)
	if err != nil || u2 == nil {
		return &createParentResp{ID: parentID, CreatedAt: time.Now().UTC().Format(time.RFC3339)}, nil
	}
	return &createParentResp{ID: parentID, CreatedAt: u2.CreatedAt.UTC().Format(time.RFC3339)}, nil
}

var ErrParentNicknameRequired = fmt.Errorf("parent nickname required")

type UpdateParentReq struct {
	AuthVersion     *uint64              `json:"auth_version"`
	Nickname        *string              `json:"nickname" binding:"required"`
	StudentBindings []studentBindingItem `json:"student_bindings" binding:"required,min=1,dive"`
}

type updateParentResp struct {
	ID        uint64 `json:"id"`
	UpdatedAt string `json:"updated_at"`
}

// An untouched legacy member has a real revision of zero. Missing the
// revision entirely is a different case handled by the edit permission check.
func lockParentEditVersion(ctx context.Context, tx *gorm.DB, kg, uid, expected uint64) (*domain.DedicatedContact, error) {
	const role = domain.ClientRoleParent
	repo := repository.NewDedicatedContactRepo(tx)
	member, err := repo.Member(ctx, kg, role, uid, true)
	if err != nil {
		return nil, err
	}
	var version uint64
	if member != nil {
		version = member.AuthVersion
	} else {
		version, err = repo.LockReviewVersion(ctx, kg, role, uid)
		if err != nil {
			return nil, err
		}
	}
	if version != expected {
		return nil, ErrDedicatedContactChanged
	}
	return member, nil
}

// The legacy PUT carries an entire list, even for a nickname-only edit.
// Compare all active links under lock. A missing revision is safe only for
// an exact echo. A confirmed member can gain a child only through POST.
func checkParentEditBindings(tx *gorm.DB, kg *domain.Kindergarten, admin, uid uint64, member *domain.DedicatedContact,
	req UpdateParentReq, previous, rows []domain.StudentParent,
) error {
	active := make(map[uint64]domain.StudentParent, len(previous))
	for _, row := range previous {
		if !row.DeletedAt.Valid {
			active[row.StudentID] = row
		}
	}
	matching := 0
	var repair *studentBindingItem
	for i, row := range rows {
		old, ok := active[row.StudentID]
		if !ok {
			if repair != nil || member != nil && (!member.Active || member.Confirmed) {
				return ErrDedicatedContactChanged
			}
			repair = &req.StudentBindings[i]
		} else if old.Relation == row.Relation && old.IsPrimary == row.IsPrimary {
			matching++
		}
	}
	unchanged := matching == len(active) && matching == len(rows)
	if kg.Status != domain.KindergartenStatusActive || !unchanged && req.AuthVersion == nil {
		return ErrDedicatedContactChanged
	}
	if repair == nil {
		return lockParentBindingGrant(tx, kg.ID, admin, "parent:manage")
	}
	// An unreviewed record needs a valid link before confirmation. A
	// correction replaces exactly one child (or supplies the missing first
	// link) and leaves every other relationship unchanged.
	if len(rows) != max(1, len(active)) || matching != len(rows)-1 {
		return ErrDedicatedContactChanged
	}
	if err := lockParentBindingGrant(tx, kg.ID, admin, "parent:manage", "student:view"); err != nil {
		return err
	}
	if _, err := lockRosterMember(tx, kg.ID, domain.ClientRoleParent, uid, true); err != nil {
		return err
	}
	return lockParentBindingStudent(tx, kg.ID, repair.ClassID, repair.StudentID)
}

func (s *ParentService) UpdateParent(ctx context.Context, kindergartenID, adminUserID, parentUserID uint64, req UpdateParentReq, ip, ua string) (*updateParentResp, error) {
	actor := rosterActor(kindergartenID, adminUserID, "parent", ip, ua)
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		kg, u, err := lockRosterTarget(tx, actor, parentUserID)
		if err != nil {
			return err
		}
		prof, err := repository.NewParentRepo(tx).FindProfile(ctx, kg.ID, u.ID)
		if err != nil {
			return err
		}
		if prof == nil {
			return fmt.Errorf("NOT_FOUND")
		}
		var member *domain.DedicatedContact
		if kg.AppChannel == domain.AppChannelDedicated && req.AuthVersion != nil {
			member, err = lockParentEditVersion(ctx, tx, kg.ID, u.ID, *req.AuthVersion)
			if err != nil {
				return err
			}
		}
		rows, err := s.buildStudentParentRows(ctx, tx, kg.ID, u.ID, req.StudentBindings)
		if err != nil {
			return err
		}
		if req.Nickname == nil {
			return ErrParentNicknameRequired
		}
		nn := strings.TrimSpace(*req.Nickname)
		nickname, writable := u.Nickname, true
		if kg.AppChannel == domain.AppChannelDedicated {
			display, local, err := rosterEditDisplay(ctx, tx, actor, u.ID)
			if err != nil {
				return err
			}
			nickname, writable = display.Nickname, local
		}
		// Only echoing an already blank dedicated label is allowed. This
		// preserves the existing account when editing child relationships.
		if nn == "" && (kg.AppChannel != domain.AppChannelDedicated || nickname != "") {
			return ErrParentNicknameRequired
		}
		if nn != nickname {
			if !writable {
				return ErrDedicatedContactReview
			}
			if err := exclusiveRosterUser(tx, kg.ID, "parent", u.ID); err != nil {
				return err
			}
			if nn != u.Nickname {
				if err := tx.Model(u).Update("nickname", nn).Error; err != nil {
					return err
				}
				nickname = nn
			}
		}
		// Preserve unchanged binding IDs and their consent boundaries. Removed
		// and replaced links cannot regain a previous class-share decision.
		var previous []domain.StudentParent
		if err := tx.Unscoped().Clauses(clause.Locking{Strength: "UPDATE"}).
			Joins("JOIN students st ON st.id=student_parents.student_id AND st.kindergarten_id=? AND st.deleted_at IS NULL", kg.ID).
			Where("student_parents.user_id=?", u.ID).Find(&previous).Error; err != nil {
			return err
		}
		if kg.AppChannel == domain.AppChannelDedicated {
			if err := checkParentEditBindings(tx, kg, adminUserID, u.ID, member, req, previous, rows); err != nil {
				return err
			}
		}
		wanted := make(map[uint64]domain.StudentParent, len(rows))
		for _, row := range rows {
			wanted[row.StudentID] = row
		}
		changed := false
		for _, row := range previous {
			next, exists := wanted[row.StudentID]
			if !row.DeletedAt.Valid && exists && next.Relation == row.Relation && next.IsPrimary == row.IsPrimary {
				delete(wanted, row.StudentID)
				continue
			}
			if row.DeletedAt.Valid && !exists {
				continue
			}
			if err := tx.Unscoped().Delete(&domain.StudentParent{}, row.ID).Error; err != nil {
				return err
			}
			changed = true
		}
		for _, row := range wanted {
			if err := tx.Create(&row).Error; err != nil {
				return err
			}
			changed = true
		}
		if changed && kg.AppChannel == domain.AppChannelDedicated {
			if err := touchCurrentMember(ctx, tx, kg.ID, "parent", u.ID); err != nil {
				return err
			}
		}
		return contactAudit(ctx, tx, actor, "parent", u.ID, "update", fmt.Sprintf(`{"nickname":%q,"bindings_changed":%t}`, redact.Name(nickname), changed))
	})
	if err != nil {
		return nil, err
	}
	return &updateParentResp{ID: parentUserID, UpdatedAt: time.Now().UTC().Format(time.RFC3339)}, nil
}

var ErrParentBindingInvalid = errors.New("invalid parent student binding")

var ErrParentBindingForbidden = errors.New("guardian binding permission changed")

func lockParentBindingGrant(tx *gorm.DB, kg, uid uint64, codes ...string) error {
	allowed, err := lockDedicatedAdminGrant(tx, kg, uid, codes...)
	if errors.Is(err, ErrTokenRevoked) || (err == nil && !allowed) {
		return ErrParentBindingForbidden
	}
	return err
}

func lockParentBindingStudent(tx *gorm.DB, kg, classID, studentID uint64) error {
	err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("students.id").
		Joins("JOIN classes cl ON cl.id=students.class_id AND cl.kindergarten_id=students.kindergarten_id AND cl.deleted_at IS NULL AND cl.status=1").
		Where("students.id=? AND students.kindergarten_id=? AND students.class_id=? AND students.status=1", studentID, kg, classID).
		Take(&domain.Student{}).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return ErrDedicatedContactChanged
	}
	return err
}

type AddParentStudentBindingReq struct {
	AuthVersion *uint64 `json:"auth_version"`
	ClassID     uint64  `json:"class_id"`
	StudentID   uint64  `json:"student_id"`
	Relation    string  `json:"relation"`
	IsPrimary   *bool   `json:"is_primary"`
}

// AddStudentBinding adds exactly one grant. It never reads a client-supplied
// roster or rewrites any other guardian's relationship.
func (s *ParentService) AddStudentBinding(ctx context.Context, actor SupportActor, parentID uint64, req AddParentStudentBindingReq) error {
	const role = domain.ClientRoleParent
	if actor.Kind != SupportActorAdmin || actor.KindergartenID == 0 || actor.AdminUserID == 0 {
		return ErrSupportKindergartenRequired
	}
	if actor.Role != role || parentID == 0 {
		return ErrSupportUserNotFound
	}
	relation, err := parseParentRelation(req.Relation)
	if err != nil || string(relation) != req.Relation || req.AuthVersion == nil || req.ClassID == 0 || req.StudentID == 0 || req.IsPrimary == nil {
		return ErrParentBindingInvalid
	}
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		kg, err := contactGarden(tx, actor.KindergartenID, true)
		if err != nil {
			return err
		}
		if kg.AppChannel != domain.AppChannelDedicated || kg.Status != domain.KindergartenStatusActive {
			return ErrSupportUserNotFound
		}
		if err := lockParentBindingGrant(tx, kg.ID, actor.AdminUserID, "parent:manage", "student:view"); err != nil {
			return err
		}
		if _, err := lockRosterMember(tx, kg.ID, role, parentID, true); err != nil {
			return err
		}
		contacts := repository.NewDedicatedContactRepo(tx)
		contact, err := contacts.FindByUser(ctx, kg.ID, role, parentID, true)
		if err != nil {
			return err
		}
		if contact == nil || !contact.Confirmed || contact.AuthVersion != *req.AuthVersion {
			return ErrDedicatedContactChanged
		}
		if err := lockParentBindingStudent(tx, kg.ID, req.ClassID, req.StudentID); err != nil {
			return err
		}
		// The unique pair includes soft-deleted rows. Reuse only the key,
		// never the old binding ID that owns prior class-share decisions.
		if err := tx.Unscoped().Where("student_id=? AND user_id=? AND deleted_at IS NOT NULL", req.StudentID, parentID).
			Delete(&domain.StudentParent{}).Error; err != nil {
			return err
		}
		link := domain.StudentParent{StudentID: req.StudentID, UserID: parentID, Relation: relation, IsPrimary: *req.IsPrimary}
		if err := tx.Create(&link).Error; err != nil {
			if repository.IsDuplicateKey(err) {
				return ErrDedicatedContactChanged
			}
			return err
		}
		if err := contacts.Touch(ctx, kg.ID, role, parentID); err != nil {
			return err
		}
		detail := fmt.Sprintf(`{"student_id":%d,"class_id":%d,"binding_id":%d,"auth_version":%d}`, link.StudentID, req.ClassID, link.ID, contact.AuthVersion+1)
		return contactAudit(ctx, tx, actor, role, parentID, "add_student_binding", detail)
	})
}

type UpdateParentStatusReq struct {
	Status int8   `json:"status" binding:"required"`
	Reason string `json:"reason"`
}

type UpdateParentStatusResp struct {
	ID          uint64 `json:"id"`
	Status      int8   `json:"status"`
	StatusLabel string `json:"status_label"`
	UpdatedAt   string `json:"updated_at"`
}

func (s *ParentService) UpdateParentStatus(ctx context.Context, kindergartenID, adminUserID, uid uint64, req UpdateParentStatusReq, ip, ua string) (*UpdateParentStatusResp, error) {
	updated, err := updateRosterStatus(ctx, s.db, rosterActor(kindergartenID, adminUserID, "parent", ip, ua), uid, req.Status, req.Reason)
	if err != nil {
		return nil, err
	}
	return &UpdateParentStatusResp{ID: uid, Status: req.Status, StatusLabel: parentStatusLabel(req.Status), UpdatedAt: updated.UTC().Format(time.RFC3339)}, nil
}

func IsParentClientErr(err error) bool {
	if isContactError(err) {
		return true
	}
	if err == nil {
		return false
	}
	switch err.Error() {
	case "NO_KINDERGARTEN", "INVALID_PHONE", "KINDERGARTEN_NOT_FOUND", "DUPLICATE_PARENT_PHONE",
		"STUDENT_BINDINGS_REQUIRED", "DUPLICATE_STUDENT_IN_BINDINGS", "INVALID_RELATION", "STUDENT_NOT_FOUND",
		"INVALID_STATUS":
		return true
	default:
		return false
	}
}
