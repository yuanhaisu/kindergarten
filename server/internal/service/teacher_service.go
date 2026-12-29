package service

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/pkg/pagination"
	"kindergarten-server/pkg/redact"
)

type TeacherService struct {
	db             *gorm.DB
	teachers       *repository.TeacherRepo
	classes        *repository.ClassRepo
	users          *repository.UserRepo
	roles          *repository.UserRoleRepo
	kg             *repository.KindergartenRepo
	oplog          *repository.OperationLogRepo
	invitationRepo *repository.TeacherInvitationRepo
	wx             WeChatAPI
	pairs          *PairService
}

func NewTeacherService(
	db *gorm.DB,
	teachers *repository.TeacherRepo,
	classes *repository.ClassRepo,
	users *repository.UserRepo,
	roles *repository.UserRoleRepo,
	kg *repository.KindergartenRepo,
	oplog *repository.OperationLogRepo,
	invitationRepo *repository.TeacherInvitationRepo,
	wx WeChatAPI,
	pairs *PairService,
) *TeacherService {
	return &TeacherService{
		db: db, teachers: teachers, classes: classes, users: users, roles: roles, kg: kg, oplog: oplog,
		invitationRepo: invitationRepo,
		wx:             wx,
		pairs:          pairs,
	}
}

func (s *TeacherService) logOp(ctx context.Context, kindergartenID, userID uint64, module, action, targetType string, targetID uint64, detail, ip, ua string) {
	_ = s.oplog.Create(ctx, &domain.OperationLog{
		KindergartenID: kindergartenID,
		UserID:         userID,
		Module:         module,
		Action:         action,
		TargetType:     targetType,
		TargetID:       targetID,
		Detail:         detail,
		IP:             ip,
		UserAgent:      truncateUATeacher(ua),
	})
}

func truncateUATeacher(ua string) string {
	if utf8.RuneCountInString(ua) <= 300 {
		return ua
	}
	return string([]rune(ua)[:300])
}

var phoneReTeacher = regexp.MustCompile(`^1[3-9]\d{9}$`)

func teacherStatusLabel(st int8) string {
	if st == 2 {
		return "离职"
	}
	return "在职"
}

type teacherClassBrief struct {
	ClassID    uint64 `json:"class_id"`
	ClassName  string `json:"class_name"`
	Title      string `json:"title"`
	TitleLabel string `json:"title_label"`
}

type teacherListItem struct {
	Contact     *ContactState       `json:"contact,omitempty"`
	ID          uint64              `json:"id"`
	Nickname    string              `json:"nickname"`
	Avatar      string              `json:"avatar"`
	Phone       string              `json:"phone"`
	Gender      int                 `json:"gender"`
	Classes     []teacherClassBrief `json:"classes"`
	Status      int8                `json:"status"`
	StatusLabel string              `json:"status_label"`
	JoinDate    string              `json:"join_date"`
	CreatedAt   string              `json:"created_at"`
}

func (s *TeacherService) ListTeachers(
	ctx context.Context,
	kindergartenID uint64,
	q pagination.Query,
	classID *uint64,
	status *int8,
	canManage bool,
) (rows []teacherListItem, total int64, page, size int, err error) {
	err = readRosterSnapshot(ctx, s.db, func(r rosterReader) error {
		rows, total, page, size, err = r.listTeachers(ctx, kindergartenID, q, classID, status, canManage)
		return err
	})
	return
}

func (s rosterReader) listTeachers(
	ctx context.Context, kindergartenID uint64, q pagination.Query, classID *uint64, status *int8, canManage bool,
) ([]teacherListItem, int64, int, int, error) {
	if kindergartenID == 0 {
		return nil, 0, 0, 0, fmt.Errorf("NO_KINDERGARTEN")
	}
	q.Normalize()
	ids, total, err := s.teachers.ListTeacherUserIDs(ctx, kindergartenID, q.Keyword, classID, status, canManage, q.Offset(), q.PageSize)
	if err != nil {
		return nil, 0, 0, 0, err
	}
	if len(ids) == 0 {
		return []teacherListItem{}, total, q.Page, q.PageSize, nil
	}
	roster, err := loadRoster(ctx, s.db, kindergartenID, "teacher", ids)
	if err != nil {
		return nil, 0, 0, 0, err
	}
	profiles := make(map[uint64]*domain.TeacherProfile, len(ids))
	for _, uid := range ids {
		p, err := s.teachers.FindProfile(ctx, kindergartenID, uid)
		if err != nil {
			return nil, 0, 0, 0, err
		}
		if p != nil {
			profiles[uid] = p
		}
	}
	ctRows, err := s.teachers.ListClassTeachersForUsersInKindergarten(ctx, kindergartenID, ids)
	if err != nil {
		return nil, 0, 0, 0, err
	}
	byUser := make(map[uint64][]domain.ClassTeacher)
	for _, ct := range ctRows {
		byUser[ct.UserID] = append(byUser[ct.UserID], ct)
	}
	out := make([]teacherListItem, 0, len(ids))
	for _, uid := range ids {
		u, err := s.users.FindByID(ctx, uid)
		if err != nil || u == nil {
			continue
		}
		p := profiles[uid]
		st := int8(1)
		var jd time.Time
		if p != nil {
			st = p.Status
			jd = p.JoinDate
		}
		jds := ""
		if !jd.IsZero() {
			jds = jd.Format("2006-01-02")
		}
		clsBriefs := make([]teacherClassBrief, 0)
		for _, ct := range byUser[uid] {
			cn := ""
			if ct.Class != nil {
				cn = ct.Class.Name
			}
			clsBriefs = append(clsBriefs, teacherClassBrief{
				ClassID: ct.ClassID, ClassName: cn,
				Title: string(ct.Title), TitleLabel: titleLabel(ct.Title),
			})
		}
		display, phone, contact := roster.forUser(u)
		if !canManage {
			contact = nil
		}
		out = append(out, teacherListItem{
			Contact: contact,
			ID:      uid, Nickname: display.Nickname, Avatar: display.Avatar, Phone: maskPhone(phone),
			Gender: display.Gender, Classes: clsBriefs, Status: st, StatusLabel: teacherStatusLabel(st),
			JoinDate: jds, CreatedAt: u.CreatedAt.UTC().Format(time.RFC3339),
		})
	}
	return out, total, q.Page, q.PageSize, nil
}

type teacherDetailStats struct {
	TotalGrowthLogs       int64   `json:"total_growth_logs"`
	TotalNotices          int64   `json:"total_notices"`
	AvgParentSatisfaction float64 `json:"avg_parent_satisfaction"`
}

type teacherDetailResp struct {
	Contact       *ContactState       `json:"contact,omitempty"`
	ID            uint64              `json:"id"`
	Nickname      string              `json:"nickname"`
	RealName      string              `json:"real_name"`
	Avatar        string              `json:"avatar"`
	Phone         string              `json:"phone"`
	Gender        int                 `json:"gender"`
	IDCardNumber  string              `json:"id_card_number,omitempty"`
	Education     string              `json:"education,omitempty"`
	Major         string              `json:"major,omitempty"`
	CertificateNo string              `json:"certificate_no,omitempty"`
	Classes       []teacherClassBrief `json:"classes"`
	Status        int8                `json:"status"`
	StatusLabel   string              `json:"status_label"`
	JoinDate      string              `json:"join_date"`
	Stats         teacherDetailStats  `json:"stats"`
	CreatedAt     string              `json:"created_at"`
}

func (s *TeacherService) GetTeacher(ctx context.Context, kindergartenID, teacherUserID uint64) (detail *teacherDetailResp, err error) {
	err = readRosterSnapshot(ctx, s.db, func(r rosterReader) error {
		detail, err = r.getTeacher(ctx, kindergartenID, teacherUserID)
		return err
	})
	return
}

func (s rosterReader) getTeacher(ctx context.Context, kindergartenID, teacherUserID uint64) (*teacherDetailResp, error) {
	if kindergartenID == 0 {
		return nil, fmt.Errorf("NO_KINDERGARTEN")
	}
	ur, err := s.roles.FindTeacherInKindergarten(ctx, teacherUserID, kindergartenID)
	if err != nil {
		return nil, err
	}
	if ur == nil {
		return nil, fmt.Errorf("NOT_FOUND")
	}
	p, err := s.teachers.FindProfile(ctx, kindergartenID, teacherUserID)
	if err != nil {
		return nil, err
	}
	if p == nil {
		return nil, fmt.Errorf("NOT_FOUND")
	}
	u, err := s.users.FindByID(ctx, teacherUserID)
	if err != nil || u == nil {
		return nil, fmt.Errorf("NOT_FOUND")
	}
	ctRows, err := s.teachers.ListClassTeachersForUsersInKindergarten(ctx, kindergartenID, []uint64{teacherUserID})
	if err != nil {
		return nil, err
	}
	clsBriefs := make([]teacherClassBrief, 0, len(ctRows))
	for _, ct := range ctRows {
		cn := ""
		if ct.Class != nil {
			cn = ct.Class.Name
		}
		clsBriefs = append(clsBriefs, teacherClassBrief{
			ClassID: ct.ClassID, ClassName: cn,
			Title: string(ct.Title), TitleLabel: titleLabel(ct.Title),
		})
	}
	gn, _ := s.teachers.CountGrowthLogsByCreator(ctx, kindergartenID, teacherUserID)
	nn, _ := s.teachers.CountNoticesByCreator(ctx, kindergartenID, teacherUserID)
	jds := ""
	if !p.JoinDate.IsZero() {
		jds = p.JoinDate.Format("2006-01-02")
	}
	roster, err := loadRoster(ctx, s.db, kindergartenID, "teacher", []uint64{teacherUserID})
	if err != nil {
		return nil, err
	}
	display, phone, contact := roster.forUser(u)
	return &teacherDetailResp{
		Contact: contact,
		ID:      teacherUserID, Nickname: display.Nickname, RealName: p.RealName, Avatar: display.Avatar,
		Phone: phone, Gender: display.Gender, IDCardNumber: display.IDCardNumber,
		Education: p.Education, Major: p.Major, CertificateNo: p.CertificateNo,
		Classes: clsBriefs, Status: p.Status, StatusLabel: teacherStatusLabel(p.Status),
		JoinDate:  jds,
		Stats:     teacherDetailStats{TotalGrowthLogs: gn, TotalNotices: nn, AvgParentSatisfaction: 0},
		CreatedAt: u.CreatedAt.UTC().Format(time.RFC3339),
	}, nil
}

type classAssignmentItem struct {
	ClassID uint64 `json:"class_id" binding:"required"`
	Title   string `json:"title" binding:"required"`
}

type CreateTeacherReq struct {
	RealName         string                `json:"real_name" binding:"required"`
	Nickname         string                `json:"nickname" binding:"required"`
	Phone            string                `json:"phone" binding:"required"`
	Gender           int                   `json:"gender"`
	Education        string                `json:"education"`
	Major            string                `json:"major"`
	CertificateNo    string                `json:"certificate_no"`
	JoinDate         string                `json:"join_date" binding:"required"`
	ClassAssignments []classAssignmentItem `json:"class_assignments"`
}

type createTeacherResp struct {
	ID         uint64 `json:"id"`
	InviteCode string `json:"invite_code"`
	ExpiresAt  string `json:"expires_at"`
	CreatedAt  string `json:"created_at"`
}

func (s *TeacherService) validateClassAssignments(
	ctx context.Context,
	kindergartenID uint64,
	items []classAssignmentItem,
) ([]domain.ClassTeacher, error) {
	seen := make(map[uint64]struct{})
	out := make([]domain.ClassTeacher, 0, len(items))
	for _, it := range items {
		if _, dup := seen[it.ClassID]; dup {
			return nil, fmt.Errorf("DUPLICATE_CLASS_IN_ASSIGNMENTS")
		}
		seen[it.ClassID] = struct{}{}
		title, err := parseTeacherTitle(it.Title)
		if err != nil {
			return nil, err
		}
		cl, err := s.classes.FindByID(ctx, kindergartenID, it.ClassID)
		if err != nil {
			return nil, err
		}
		if cl == nil {
			return nil, fmt.Errorf("CLASS_NOT_FOUND")
		}
		out = append(out, domain.ClassTeacher{ClassID: it.ClassID, Title: title, Status: 1})
	}
	return out, nil
}

func lockTeacherClasses(tx *gorm.DB, kgID uint64, assignments []domain.ClassTeacher) error {
	ids := make([]uint64, len(assignments))
	for i, assignment := range assignments {
		ids[i] = assignment.ClassID
	}
	return repository.LockClassIDs(tx, kgID, ids)
}

func (s *TeacherService) CreateTeacher(
	ctx context.Context,
	kindergartenID, adminUserID uint64,
	req CreateTeacherReq,
	ip, ua string,
) (*createTeacherResp, error) {
	if kindergartenID == 0 {
		return nil, fmt.Errorf("NO_KINDERGARTEN")
	}
	if domain.NormalizeDedicatedPhone(req.Phone) == "" {
		return nil, fmt.Errorf("INVALID_PHONE")
	}
	if len(req.ClassAssignments) == 0 {
		return nil, fmt.Errorf("CLASS_ASSIGNMENTS_REQUIRED")
	}
	jd, err := parseDate(req.JoinDate)
	if err != nil {
		return nil, fmt.Errorf("INVALID_JOIN_DATE")
	}
	assignments, err := s.validateClassAssignments(ctx, kindergartenID, req.ClassAssignments)
	if err != nil {
		return nil, err
	}
	var teacherID uint64
	var inv *domain.TeacherInvitation
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		kg, err := contactGarden(tx, kindergartenID, true)
		if err != nil {
			return err
		}
		if kg.AppChannel == domain.AppChannelShared && !phoneReTeacher.MatchString(req.Phone) {
			return errors.New("INVALID_PHONE")
		}
		if err := lockTeacherClasses(tx, kg.ID, assignments); err != nil {
			return err
		}
		u, contact, err := resolveRosterUser(ctx, tx, kg, "teacher", req.Phone, repository.UserProfileDefaults{Nickname: strings.TrimSpace(req.Nickname), Gender: req.Gender}, false, 0)
		if err != nil {
			return err
		}
		if contact != nil {
			req.Phone = contact.Phone
		}
		teacherID = u.ID
		kid := kindergartenID
		nur := &domain.UserRole{
			UserID:           teacherID,
			Role:             "teacher",
			KindergartenID:   &kid,
			KindergartenName: kg.Name,
		}
		if err := tx.Create(nur).Error; err != nil {
			return err
		}
		prof := &domain.TeacherProfile{
			UserID: teacherID, KindergartenID: kindergartenID,
			RealName: strings.TrimSpace(req.RealName), Education: req.Education, Major: req.Major,
			CertificateNo: req.CertificateNo, JoinDate: jd, Status: 1,
		}
		if err := tx.Create(prof).Error; err != nil {
			return err
		}
		for i := range assignments {
			assignments[i].UserID = teacherID
			assignments[i].ID = 0
			if err := tx.Create(&assignments[i]).Error; err != nil {
				return err
			}
		}
		if err := registrationAudit(ctx, tx, kindergartenID, adminUserID, ip, ua, contact); err != nil {
			return err
		}
		if contact != nil && !contact.Confirmed {
			return nil
		}
		inv, err = s.replacePendingInvitation(ctx, tx, kindergartenID, teacherID)
		return err
	})
	if err != nil {
		return nil, err
	}
	s.logOp(ctx, kindergartenID, adminUserID, "teachers", "create", "teacher", teacherID,
		fmt.Sprintf(`{"phone":%q,"nickname":%q}`, redact.Phone(req.Phone), redact.Name(req.Nickname)), ip, ua)
	u2, err := s.users.FindByID(ctx, teacherID)
	inviteCode, expiry := "", ""
	if inv != nil {
		inviteCode = inv.Token
		expiry = inv.ExpiresAt.UTC().Format(time.RFC3339)
	}
	if err != nil || u2 == nil {
		return &createTeacherResp{ID: teacherID, InviteCode: inviteCode, ExpiresAt: expiry, CreatedAt: time.Now().UTC().Format(time.RFC3339)}, nil
	}
	return &createTeacherResp{ID: teacherID, InviteCode: inviteCode, ExpiresAt: expiry, CreatedAt: u2.CreatedAt.UTC().Format(time.RFC3339)}, nil
}

// TeacherInvitationInfo 邀请码信息。
type TeacherInvitationInfo struct {
	Token     string `json:"token"`
	Status    int8   `json:"status"`
	ExpiresAt string `json:"expires_at"`
	CreatedAt string `json:"created_at"`
}

// Teacher invitation rows are never reusable across a change of membership.
// Read, issue and rotate recheck eligibility under the same garden lock.
func (s *TeacherService) GetTeacherInvitation(ctx context.Context, kindergartenID, teacherUserID uint64) (*TeacherInvitationInfo, error) {
	inv, err := s.teacherInvitation(ctx, kindergartenID, teacherUserID, "read")
	if errors.Is(err, ErrDedicatedContactReview) || errors.Is(err, ErrSupportIdentityRemains) || errors.Is(err, ErrSupportUserNotFound) || IsNotFound(err) {
		return nil, nil
	}
	return invitationInfo(inv), err
}

func (s *TeacherService) RegenerateTeacherInvitation(ctx context.Context, kindergartenID, adminUserID, teacherUserID uint64) (*TeacherInvitationInfo, error) {
	inv, err := s.teacherInvitation(ctx, kindergartenID, teacherUserID, "rotate")
	if errors.Is(err, ErrSupportUserNotFound) {
		return nil, fmt.Errorf("NOT_FOUND")
	}
	return invitationInfo(inv), err
}

func (s *TeacherService) GenerateInviteQRCode(ctx context.Context, kindergartenID, teacherUserID uint64) ([]byte, error) {
	kg, err := contactGarden(s.db.WithContext(ctx), kindergartenID, false)
	if err != nil {
		return nil, err
	}
	if kg.AppChannel == domain.AppChannelDedicated {
		return s.dedicatedInviteCode(ctx, kindergartenID, teacherUserID)
	}
	if kg.AppChannel != domain.AppChannelShared || s.wx == nil {
		return nil, ErrDedicatedContactReview
	}
	inv, err := s.teacherInvitation(ctx, kindergartenID, teacherUserID, "issue")
	if err != nil {
		return nil, err
	}
	return s.wx.GetWXACodeUnlimit(ctx, "invite_code="+inv.Token, "pages/index/index")
}

// GenerateTaskShareCard 生成指向家长端任务详情的小程序码（PNG），供老师转发班级群。
//
// 必须走家长端凭据（GetParentWXACodeUnlimit）：用老师端凭据生成的码会把家长带进老师端小程序。
// scene 只用任务 id（`t=<id>`，≤32 字符）；envVersion 取配置 wechat.code_env_version。
func (s *TeacherService) GenerateTaskShareCard(
	ctx context.Context,
	kindergartenID, classID, taskID uint64,
) (map[string]any, error) {
	// 任务可见范围与老师端一致：本园 + 本班，已删除的任务不能继续转发。
	var task domain.ParentTask
	if err := s.db.WithContext(ctx).
		Where("id = ? AND kindergarten_id = ? AND class_id = ?", taskID, kindergartenID, classID).
		First(&task).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return nil, fmt.Errorf("NOT_FOUND")
		}
		return nil, err
	}

	kg, err := contactGarden(s.db.WithContext(ctx), kindergartenID, false)
	if err != nil {
		return nil, err
	}
	if s.wx == nil {
		return nil, ErrDedicatedContactReview
	}
	var peer LiveMiniapp
	callCtx := ctx
	if kg.AppChannel == domain.AppChannelDedicated {
		peer, err = s.sharePeer(ctx, kindergartenID, classID, taskID)
		if err != nil {
			return nil, err
		}
		callCtx = auth.WithWeChatTarget(ctx, peer.Target)
	} else if _, scoped := sessionFrom(ctx); scoped || kg.AppChannel != domain.AppChannelShared {
		return nil, ErrDedicatedContactReview
	}
	const page = "pages/tasks/detail"
	scene := fmt.Sprintf("t=%d", taskID)
	envVersion := s.wx.CodeEnvVersion()
	png, err := s.wx.GetParentWXACodeUnlimit(callCtx, scene, page, envVersion)
	if err != nil {
		return nil, err
	}
	if len(png) == 0 {
		return nil, ErrEntryClientUnavailable
	}
	out := map[string]any{
		"task_id":      taskID,
		"page":         page,
		"scene":        scene,
		"env_version":  envVersion,
		"image_base64": base64.StdEncoding.EncodeToString(png),
	}
	if kg.AppChannel == domain.AppChannelDedicated {
		fresh, err := s.sharePeer(ctx, kindergartenID, classID, taskID)
		if err != nil || fresh != peer {
			return nil, ErrDedicatedContactReview
		}
		out["parent_app_id"] = peer.Target.AppID
	}
	return out, nil
}

func generateInviteCode() string {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		panic(fmt.Sprintf("generateInviteCode: rand.Read failed: %v", err))
	}
	return hex.EncodeToString(b)
}

type UpdateTeacherReq struct {
	OriginalPhone    *string               `json:"original_phone"`
	Nickname         string                `json:"nickname"`
	Phone            string                `json:"phone"`
	Gender           int                   `json:"gender"`
	Education        string                `json:"education"`
	ClassAssignments []classAssignmentItem `json:"class_assignments"`
}

type updateTeacherResp struct {
	ID        uint64 `json:"id"`
	UpdatedAt string `json:"updated_at"`
}

var (
	ErrTeacherPhoneStale  = errors.New("STALE_TEACHER_PHONE")
	ErrTeacherPhoneReview = errors.New("TEACHER_PHONE_REVIEW")
)

// 共享端的号码属于整条账号。普通老师管理权限不能更正其他园、其他角色或已绑定账号的号码。
func checkTeacherPhoneChange(tx *gorm.DB, kgID, userID uint64) error {
	var others []domain.UserRole
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("id").
		Where("user_id = ? AND (kindergarten_id IS NULL OR kindergarten_id <> ? OR role <> ?)", userID, kgID, domain.ClientRoleTeacher).
		Limit(1).Find(&others).Error; err != nil {
		return err
	}
	if len(others) > 0 {
		return ErrTeacherPhoneReview
	}
	var identities []domain.UserIdentity
	if err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Select("id").
		Where("user_id = ?", userID).Limit(1).Find(&identities).Error; err != nil {
		return err
	}
	if len(identities) > 0 {
		return ErrSupportIdentityRemains
	}
	return nil
}

func (s *TeacherService) UpdateTeacher(ctx context.Context, kindergartenID, adminUserID, teacherUserID uint64, req UpdateTeacherReq, ip, ua string) (*updateTeacherResp, error) {
	if kindergartenID == 0 {
		return nil, fmt.Errorf("NO_KINDERGARTEN")
	}
	assignments, err := s.validateClassAssignments(ctx, kindergartenID, req.ClassAssignments)
	if err != nil {
		return nil, err
	}
	actor := rosterActor(kindergartenID, adminUserID, "teacher", ip, ua)
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		kg, u, err := lockRosterTarget(tx, actor, teacherUserID)
		if err != nil {
			return err
		}
		if err := lockTeacherClasses(tx, kg.ID, assignments); err != nil {
			return err
		}
		locked := repository.NewTeacherRepo(tx.Clauses(clause.Locking{Strength: "UPDATE"}))
		profile, err := locked.FindProfile(ctx, kg.ID, u.ID)
		if err != nil {
			return err
		}
		if profile == nil {
			return fmt.Errorf("NOT_FOUND")
		}
		if len(assignments) > 0 {
			// Compare against current memberships, even when a form or an
			// enclosing transaction predates a transfer or departure.
			previous, err := locked.ListClassTeachersForUsersInKindergarten(ctx, kg.ID, []uint64{u.ID})
			if err != nil {
				return err
			}
			for i := range assignments {
				assignments[i].UserID = u.ID
			}
			if len(repository.ChangedTeacherIDs(previous, assignments)) == 0 {
				assignments = nil
			} else if kg.AppChannel == domain.AppChannelDedicated && profile.Status != 1 {
				return ErrDedicatedContactReview
			}
		}
		var detail string
		if kg.AppChannel == domain.AppChannelDedicated {
			detail, err = updateDedicatedTeacher(ctx, tx, actor, u, req)
		} else {
			detail, err = updateTeacherAccount(tx, kg.ID, u, req)
		}
		if err != nil {
			return err
		}
		if req.Education != "" && req.Education != profile.Education {
			if err := tx.Model(profile).Update("education", req.Education).Error; err != nil {
				return err
			}
		}
		if len(assignments) > 0 {
			if err := repository.NewTeacherRepo(tx).DeleteClassTeachersForUserInKindergarten(ctx, u.ID, kg.ID); err != nil {
				return err
			}
			for i := range assignments {
				if err := tx.Create(&assignments[i]).Error; err != nil {
					return err
				}
			}
			if kg.AppChannel == domain.AppChannelDedicated {
				if err := touchCurrentMember(ctx, tx, kg.ID, "teacher", u.ID); err != nil {
					return err
				}
				if err := expireRosterGrants(tx, kg.ID, "teacher", u.ID); err != nil {
					return err
				}
			}
		}
		return contactAudit(ctx, tx, actor, "teacher", u.ID, "update", detail)
	})
	if err != nil {
		return nil, err
	}
	return &updateTeacherResp{ID: teacherUserID, UpdatedAt: time.Now().UTC().Format(time.RFC3339)}, nil
}

// The original number belongs to the locked local record. A global account
// phone, including a historical one, is never a valid substitute.
func updateDedicatedTeacher(ctx context.Context, tx *gorm.DB, actor SupportActor, u *domain.User, req UpdateTeacherReq) (string, error) {
	kg := actor.KindergartenID
	if strings.TrimSpace(req.Phone) != "" || req.OriginalPhone != nil {
		next := domain.NormalizeDedicatedPhone(req.Phone)
		if next == "" {
			return "", errors.New("INVALID_PHONE")
		}
		old, err := repository.NewDedicatedContactRepo(tx).Member(ctx, kg, domain.ClientRoleTeacher, u.ID, true)
		if err != nil {
			return "", err
		}
		if old == nil {
			return "", ErrDedicatedContactReview
		}
		if req.OriginalPhone == nil && next != old.Phone || req.OriginalPhone != nil && domain.NormalizeDedicatedPhone(*req.OriginalPhone) != old.Phone {
			return "", ErrTeacherPhoneStale
		}
		if err := correctDedicatedPhone(ctx, tx, actor, domain.ClientRoleTeacher, u.ID, next); err != nil {
			return "", err
		}
	}
	display, writable, err := rosterEditDisplay(ctx, tx, actor, u.ID)
	if err != nil {
		return "", err
	}
	nn := strings.TrimSpace(req.Nickname)
	changeName := nn != "" && nn != display.Nickname
	changeGender := req.Gender > 0 && req.Gender != display.Gender
	if changeName || changeGender {
		if !writable {
			return "", ErrDedicatedContactReview
		}
		if err := exclusiveRosterUser(tx, kg, domain.ClientRoleTeacher, u.ID); err != nil {
			return "", err
		}
		fields := map[string]any{}
		if changeName && nn != u.Nickname {
			fields["nickname"] = nn
			display.Nickname = nn
		}
		if changeGender && req.Gender != u.Gender {
			fields["gender"] = req.Gender
		}
		if len(fields) > 0 {
			if err := tx.Model(u).Updates(fields).Error; err != nil {
				return "", err
			}
		}
	}
	return fmt.Sprintf(`{"nickname":%q}`, redact.Name(display.Nickname)), nil
}

func updateTeacherAccount(tx *gorm.DB, kgID uint64, u *domain.User, req UpdateTeacherReq) (string, error) {
	fields := make(map[string]any)
	if nn := strings.TrimSpace(req.Nickname); nn != "" {
		u.Nickname = nn
		fields["nickname"] = nn
	}
	if req.Gender > 0 {
		fields["gender"] = req.Gender
	}
	detail := fmt.Sprintf(`{"nickname":%q}`, redact.Name(u.Nickname))
	phone := strings.TrimSpace(req.Phone)
	changePhone := phone != "" && phone != u.Phone
	if phone != "" || req.OriginalPhone != nil {
		if !phoneReTeacher.MatchString(phone) {
			return "", errors.New("INVALID_PHONE")
		}
		// 旧版完整表单允许原号回显，但不能据此更正号码。
		if (req.OriginalPhone == nil && changePhone) || (req.OriginalPhone != nil && *req.OriginalPhone != u.Phone) {
			return "", ErrTeacherPhoneStale
		}
	}
	if !changePhone && len(fields) == 0 {
		return detail, nil
	}
	query := tx.Model(&domain.User{}).Where("id = ?", u.ID)
	if changePhone {
		if err := checkTeacherPhoneChange(tx, kgID, u.ID); err != nil {
			return "", err
		}
		// 预读后仍可能有人更正。条件写入失败时，昵称、带班与审计一起回滚。
		query = query.Where("phone = ?", u.Phone)
		fields["phone"] = phone
		detail = fmt.Sprintf(`{"nickname":%q,"original_phone":%q,"phone":%q}`,
			redact.Name(u.Nickname), redact.Phone(u.Phone), redact.Phone(phone))
	}
	res := query.Updates(fields)
	if changePhone && repository.IsDuplicateKey(res.Error) {
		return "", ErrSupportPhoneConflict
	}
	if res.Error != nil {
		return "", res.Error
	}
	if changePhone && res.RowsAffected != 1 {
		return "", ErrTeacherPhoneStale
	}
	if changePhone {
		if err := expireRosterGrants(tx, kgID, domain.ClientRoleTeacher, u.ID); err != nil {
			return "", err
		}
	}
	return detail, nil
}

func (s *TeacherService) DeleteTeacher(ctx context.Context, kindergartenID, adminUserID, teacherUserID uint64, ip, ua string) error {
	actor := rosterActor(kindergartenID, adminUserID, "teacher", ip, ua)
	return s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		kg, user, err := lockRosterTarget(tx, actor, teacherUserID)
		if err != nil {
			return err
		}
		if kg.AppChannel == domain.AppChannelDedicated {
			if err := localIdentityRemains(tx, kg.ID, "teacher", teacherUserID); err != nil {
				return err
			}
			active := false
			if err := revokeContact(ctx, tx, kg.ID, "teacher", user, &active); err != nil {
				return err
			}
		} else if err := expireRosterGrants(tx, kg.ID, "teacher", teacherUserID); err != nil {
			return err
		}
		teachers := repository.NewTeacherRepo(tx)
		if err := teachers.DeleteClassTeachersForUserInKindergarten(ctx, teacherUserID, kg.ID); err != nil {
			return err
		}
		if err := repository.NewUserRoleRepo(tx).DeleteTeacherRole(ctx, teacherUserID, kg.ID); err != nil {
			return err
		}
		if err := teachers.UnscopedDeleteProfile(ctx, kg.ID, teacherUserID); err != nil {
			return err
		}
		return contactAudit(ctx, tx, actor, "teacher", teacherUserID, "delete", "{}")
	})
}

type UpdateTeacherStatusReq struct {
	Status int8   `json:"status"`
	Reason string `json:"reason"`
}

type UpdateTeacherStatusResp struct {
	ID          uint64 `json:"id"`
	Status      int8   `json:"status"`
	StatusLabel string `json:"status_label"`
	UpdatedAt   string `json:"updated_at"`
}

func (s *TeacherService) UpdateTeacherStatus(ctx context.Context, kindergartenID, adminUserID, uid uint64, req UpdateTeacherStatusReq, ip, ua string) (*UpdateTeacherStatusResp, error) {
	updated, err := updateRosterStatus(ctx, s.db, rosterActor(kindergartenID, adminUserID, "teacher", ip, ua), uid, req.Status, req.Reason)
	if err != nil {
		return nil, err
	}
	return &UpdateTeacherStatusResp{ID: uid, Status: req.Status, StatusLabel: teacherStatusLabel(req.Status), UpdatedAt: updated.UTC().Format(time.RFC3339)}, nil
}

func IsTeacherClientErr(err error) bool {
	if isContactError(err) {
		return true
	}
	if err == nil {
		return false
	}
	switch err.Error() {
	case "NO_KINDERGARTEN", "INVALID_PHONE", "CLASS_ASSIGNMENTS_REQUIRED", "INVALID_JOIN_DATE",
		"KINDERGARTEN_NOT_FOUND", "DUPLICATE_TEACHER_PHONE", "DUPLICATE_CLASS_IN_ASSIGNMENTS",
		"CLASS_NOT_FOUND", "INVALID_STATUS", "INVALID_TEACHER_TITLE":
		return true
	default:
		return false
	}
}
