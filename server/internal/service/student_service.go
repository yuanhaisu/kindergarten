package service

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/xuri/excelize/v2"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/pkg/pagination"
	"kindergarten-server/pkg/redact"
)

type StudentService struct {
	db       *gorm.DB
	students *repository.StudentRepo
	classes  *repository.ClassRepo
	users    *repository.UserRepo
	roles    *repository.UserRoleRepo
	kg       *repository.KindergartenRepo
	oplog    *repository.OperationLogRepo
}

func NewStudentService(
	db *gorm.DB,
	students *repository.StudentRepo,
	classes *repository.ClassRepo,
	users *repository.UserRepo,
	roles *repository.UserRoleRepo,
	kg *repository.KindergartenRepo,
	oplog *repository.OperationLogRepo,
) *StudentService {
	return &StudentService{
		db: db, students: students, classes: classes, users: users, roles: roles, kg: kg, oplog: oplog,
	}
}

func (s *StudentService) logOp(ctx context.Context, kindergartenID, userID uint64, module, action, targetType string, targetID uint64, detail, ip, ua string) {
	_ = s.oplog.Create(ctx, &domain.OperationLog{
		KindergartenID: kindergartenID,
		UserID:         userID,
		Module:         module,
		Action:         action,
		TargetType:     targetType,
		TargetID:       targetID,
		Detail:         detail,
		IP:             ip,
		UserAgent:      truncateUAStudent(ua),
	})
}

func truncateUAStudent(ua string) string {
	if utf8.RuneCountInString(ua) <= 300 {
		return ua
	}
	return string([]rune(ua)[:300])
}

var phoneReStudent = regexp.MustCompile(`^1[3-9]\d{9}$`)

func statusLabel(st int8) string {
	switch st {
	case 0:
		return "待入学"
	case 1:
		return "在读"
	case 2:
		return "毕业"
	case 3:
		return "退学"
	default:
		return "未知"
	}
}

// applyStudentStatusChange 把状态迁移落到实体上，并维护 status_changed_at。
//
// 只有状态真的变化时才动时间戳：重复提交同一状态不能把毕业 90 天窗口往后推。
// 改为 2 毕业 / 3 退学 时写 now（家长端留存窗口从这里起算）；改为 0/1 时清空。
// 历史数据（迁移前毕业/退学，时间戳为空）不在这里回填，读取端按「已过期」处理。
func applyStudentStatusChange(st *domain.Student, next int8, now time.Time) {
	if st.Status == next {
		return
	}
	st.Status = next
	switch next {
	case 2, 3:
		t := now
		st.StatusChangedAt = &t
	default:
		st.StatusChangedAt = nil
	}
}

func relationLabel(rel domain.ParentRelation) string {
	switch rel {
	case domain.RelationFather:
		return "爸爸"
	case domain.RelationMother:
		return "妈妈"
	case domain.RelationGrandfather:
		return "爷爷"
	case domain.RelationGrandmother:
		return "奶奶"
	case domain.RelationOther:
		return "其他"
	default:
		return string(rel)
	}
}

func ageCN(birth, ref time.Time) string {
	if birth.IsZero() {
		return ""
	}
	y1, m1, d1 := birth.Date()
	y2, m2, d2 := ref.Date()
	years := y2 - y1
	if m2 < m1 || (m2 == m1 && d2 < d1) {
		years--
	}
	if years < 0 {
		return "0岁"
	}
	months := (y2-y1)*12 + int(m2-m1)
	if d2 < d1 {
		months--
	}
	half := (months - years*12) >= 6
	if half {
		return fmt.Sprintf("%d岁半", years)
	}
	return fmt.Sprintf("%d岁", years)
}

func parseDate(s string) (time.Time, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return time.Time{}, fmt.Errorf("empty")
	}
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t, nil
	}
	return time.ParseInLocation("2006-01-02", s, time.Local)
}

// 同园单建与导入先锁同一行。必须在创建事务的首次快照读之前调用，
// 让排队的事务看到前一笔已提交号码。历史软删号码也保留。
func nextStudentNo(tx *gorm.DB, kgID uint64, year int) (string, error) {
	var locked uint64
	if err := tx.Raw("SELECT id FROM kindergartens WHERE id=? AND deleted_at IS NULL FOR UPDATE", kgID).Row().Scan(&locked); err != nil {
		return "", err
	}
	var last uint64
	if err := tx.Raw("SELECT COALESCE(MAX(CAST(SUBSTRING(student_no,5) AS UNSIGNED)),0) FROM students WHERE kindergarten_id=? AND student_no REGEXP ?", kgID, fmt.Sprintf("^%d[0-9]{5,9}$", year)).Row().Scan(&last); err != nil {
		return "", err
	}
	if last >= 999999999 {
		return "", fmt.Errorf("STUDENT_NUMBER_EXHAUSTED")
	}
	return fmt.Sprintf("%d%05d", year, last+1), nil
}

// --- list ---

type studentListItem struct {
	ID           uint64 `json:"id"`
	Name         string `json:"name"`
	Avatar       string `json:"avatar"`
	Gender       int8   `json:"gender"`
	Birthday     string `json:"birthday"`
	Age          string `json:"age"`
	StudentNo    string `json:"student_no"`
	ClassName    string `json:"class_name"`
	ClassID      uint64 `json:"class_id"`
	Status       int8   `json:"status"`
	StatusLabel  string `json:"status_label"`
	EnrollDate   string `json:"enroll_date"`
	ParentsCount int64  `json:"parents_count"`
	CreatedAt    string `json:"created_at"`
	// 人脸底库聚合状态（0未录入 1已注册 2注册失败 3注册中），列表展示用
	FaceStatus      int8   `json:"face_status"`
	FaceStatusLabel string `json:"face_status_label"`
	FaceCount       int64  `json:"face_count"`
}

func (s *StudentService) ListStudents(
	ctx context.Context,
	kindergartenID uint64,
	q pagination.Query,
	classID *uint64,
	status *int8,
) ([]studentListItem, int64, int, int, error) {
	if kindergartenID == 0 {
		return nil, 0, 0, 0, fmt.Errorf("NO_KINDERGARTEN")
	}
	q.Normalize()
	list, total, err := s.students.List(ctx, kindergartenID, classID, status, q.Keyword, q.Offset(), q.PageSize)
	if err != nil {
		return nil, 0, 0, 0, err
	}
	ids := make([]uint64, 0, len(list))
	for _, st := range list {
		ids = append(ids, st.ID)
	}
	pc, err := s.students.CountParentsByStudentIDs(ctx, ids)
	if err != nil {
		return nil, 0, 0, 0, err
	}
	// 底库聚合状态：一次分组查询处理本页全部学生（避免逐行统计）
	type faceAggRow struct {
		StudentID uint64
		Total     int64
		Indexed   int64
		Failed    int64
	}
	faceAgg := map[uint64]faceAggRow{}
	if len(ids) > 0 {
		var frs []faceAggRow
		if err := s.db.WithContext(ctx).Model(&domain.StudentFace{}).
			Select("student_id, COUNT(*) AS total, SUM(CASE WHEN status = 1 THEN 1 ELSE 0 END) AS indexed, SUM(CASE WHEN status = 2 THEN 1 ELSE 0 END) AS failed").
			Where("student_id IN ?", ids).Group("student_id").Scan(&frs).Error; err != nil {
			return nil, 0, 0, 0, err
		}
		for _, fr := range frs {
			faceAgg[fr.StudentID] = fr
		}
	}
	ref := time.Now()
	out := make([]studentListItem, 0, len(list))
	for _, st := range list {
		cn := ""
		if st.Class != nil {
			cn = st.Class.Name
		}
		bd := ""
		if !st.Birthday.IsZero() {
			bd = st.Birthday.Format("2006-01-02")
		}
		ed := ""
		if !st.EnrollDate.IsZero() {
			ed = st.EnrollDate.Format("2006-01-02")
		}
		agg := faceAgg[st.ID]
		faceStatus := aggregateFaceStatus(agg.Total, agg.Indexed, agg.Failed)
		out = append(out, studentListItem{
			ID:              st.ID,
			Name:            st.Name,
			Avatar:          st.Avatar,
			Gender:          st.Gender,
			Birthday:        bd,
			Age:             ageCN(st.Birthday, ref),
			StudentNo:       st.StudentNo,
			ClassName:       cn,
			ClassID:         st.ClassID,
			Status:          st.Status,
			StatusLabel:     statusLabel(st.Status),
			EnrollDate:      ed,
			ParentsCount:    pc[st.ID],
			CreatedAt:       st.CreatedAt.UTC().Format(time.RFC3339),
			FaceStatus:      faceStatus,
			FaceStatusLabel: faceStatusLabel(faceStatus),
			FaceCount:       agg.Total,
		})
	}
	return out, total, q.Page, q.PageSize, nil
}

// --- detail ---

type studentParentDetail struct {
	UserID        uint64 `json:"user_id"`
	Name          string `json:"name"`
	Phone         string `json:"phone"`
	Relation      string `json:"relation"`
	RelationLabel string `json:"relation_label"`
	IsPrimary     bool   `json:"is_primary"`
	Avatar        string `json:"avatar,omitempty"`
	IDCardNumber  string `json:"id_card_number,omitempty"`
}

type pickupAuthBrief struct {
	ID       uint64 `json:"id"`
	Name     string `json:"name"`
	Relation string `json:"relation"`
	Phone    string `json:"phone"`
	Status   int8   `json:"status"`
}

type studentDetailResp struct {
	ID                   uint64                `json:"id"`
	Name                 string                `json:"name"`
	Avatar               string                `json:"avatar"`
	Gender               int8                  `json:"gender"`
	Birthday             string                `json:"birthday"`
	Age                  string                `json:"age"`
	StudentNo            string                `json:"student_no"`
	IDCardNumber         string                `json:"id_card_number,omitempty"`
	HealthNote           string                `json:"health_note,omitempty"`
	Address              string                `json:"address,omitempty"`
	ClassID              uint64                `json:"class_id"`
	ClassName            string                `json:"class_name"`
	EnrollDate           string                `json:"enroll_date"`
	Status               int8                  `json:"status"`
	StatusLabel          string                `json:"status_label"`
	Parents              []studentParentDetail `json:"parents"`
	PickupAuthorizations []pickupAuthBrief     `json:"pickup_authorizations"`
	CreatedAt            string                `json:"created_at"`
}

func (s *StudentService) GetStudent(ctx context.Context, kindergartenID, studentID uint64) (*studentDetailResp, error) {
	if kindergartenID == 0 {
		return nil, fmt.Errorf("NO_KINDERGARTEN")
	}
	st, err := s.students.FindByID(ctx, kindergartenID, studentID)
	if err != nil {
		return nil, err
	}
	if st == nil {
		return nil, fmt.Errorf("NOT_FOUND")
	}
	par, err := s.students.ListParentsWithUser(ctx, studentID)
	if err != nil {
		return nil, err
	}
	pu, err := s.students.ListPickupAuthorizations(ctx, studentID)
	if err != nil {
		return nil, err
	}
	ref := time.Now()
	cn := ""
	if st.Class != nil {
		cn = st.Class.Name
	}
	bd := ""
	if !st.Birthday.IsZero() {
		bd = st.Birthday.Format("2006-01-02")
	}
	ed := ""
	if !st.EnrollDate.IsZero() {
		ed = st.EnrollDate.Format("2006-01-02")
	}
	ids := make([]uint64, 0, len(par))
	for _, p := range par {
		ids = append(ids, p.UserID)
	}
	roster, err := loadRoster(ctx, s.db, kindergartenID, "parent", ids)
	if err != nil {
		return nil, err
	}
	parents := make([]studentParentDetail, 0, len(par))
	for _, p := range par {
		item := studentParentDetail{
			UserID:        p.UserID,
			Relation:      string(p.Relation),
			RelationLabel: relationLabel(p.Relation),
			IsPrimary:     p.IsPrimary,
		}
		if p.User != nil {
			display, phone, _ := roster.forUser(p.User)
			item.Name = display.Nickname
			item.Phone = phone
			item.Avatar = display.Avatar
			item.IDCardNumber = display.IDCardNumber
		}
		parents = append(parents, item)
	}
	picks := make([]pickupAuthBrief, 0, len(pu))
	for _, a := range pu {
		picks = append(picks, pickupAuthBrief{
			ID: a.ID, Name: a.Name, Relation: a.Relation, Phone: a.Phone, Status: a.Status,
		})
	}
	return &studentDetailResp{
		ID:                   st.ID,
		Name:                 st.Name,
		Avatar:               st.Avatar,
		Gender:               st.Gender,
		Birthday:             bd,
		Age:                  ageCN(st.Birthday, ref),
		StudentNo:            st.StudentNo,
		IDCardNumber:         st.IDCardNumber,
		HealthNote:           st.HealthNote,
		Address:              st.Address,
		ClassID:              st.ClassID,
		ClassName:            cn,
		EnrollDate:           ed,
		Status:               st.Status,
		StatusLabel:          statusLabel(st.Status),
		Parents:              parents,
		PickupAuthorizations: picks,
		CreatedAt:            st.CreatedAt.UTC().Format(time.RFC3339),
	}, nil
}

// --- create ---

type createParentItem struct {
	ParentUserID uint64 `json:"parent_user_id"`
	Name         string `json:"name" binding:"required"`
	Phone        string `json:"phone" binding:"required"`
	Relation     string `json:"relation" binding:"required"`
	IsPrimary    bool   `json:"is_primary"`
	IDCardNumber string `json:"id_card_number"`
}

type CreateStudentReq struct {
	Name         string             `json:"name" binding:"required,max=50"`
	Gender       int8               `json:"gender"`
	Birthday     string             `json:"birthday" binding:"required"`
	IDCardNumber string             `json:"id_card_number"`
	HealthNote   string             `json:"health_note"`
	Address      string             `json:"address"`
	ClassID      uint64             `json:"class_id" binding:"required"`
	EnrollDate   string             `json:"enroll_date" binding:"required"`
	Parents      []createParentItem `json:"parents"`
}

type createStudentResp struct {
	ID        uint64 `json:"id"`
	StudentNo string `json:"student_no"`
	CreatedAt string `json:"created_at"`
}

func validParentRelation(rel string) bool {
	switch domain.ParentRelation(rel) {
	case domain.RelationFather, domain.RelationMother, domain.RelationGrandfather, domain.RelationGrandmother, domain.RelationOther:
		return true
	default:
		return false
	}
}

func validateParents(parents []createParentItem, dedicated bool) error {
	if len(parents) == 0 {
		return fmt.Errorf("PARENTS_REQUIRED")
	}
	seen := make(map[string]struct{}, len(parents))
	for _, p := range parents {
		if dedicated {
			p.Phone = domain.NormalizeDedicatedPhone(p.Phone)
		}
		if !phoneReStudent.MatchString(p.Phone) {
			return fmt.Errorf("INVALID_PHONE")
		}
		if _, dup := seen[p.Phone]; dup {
			return fmt.Errorf("DUPLICATE_PARENT_PHONE")
		}
		seen[p.Phone] = struct{}{}
		if !validParentRelation(p.Relation) {
			return fmt.Errorf("INVALID_RELATION")
		}
	}
	return nil
}

func (s *StudentService) persistStudentWithParentsInTx(
	ctx context.Context,
	tx *gorm.DB,
	kindergartenID, adminUserID uint64,
	ip, ua string,
	kg *domain.Kindergarten,
	st *domain.Student,
	parents []createParentItem,
) error {
	number, err := nextStudentNo(tx, kindergartenID, time.Now().Year())
	if err != nil {
		return err
	}
	locked, err := contactGarden(tx, kindergartenID, true)
	if err != nil {
		return err
	}
	if locked.AppChannel != kg.AppChannel {
		return ErrDedicatedContactChanged
	}
	if err := repository.LockClassIDs(tx, kindergartenID, []uint64{st.ClassID}); err != nil {
		return err
	}
	st.StudentNo = number
	create := tx
	if st.Birthday.IsZero() {
		// The import contract allows an unknown birthday. Leave the nullable
		// column unset instead of inserting a synthetic or MySQL zero date.
		create = tx.Omit("Birthday")
	}
	if err := create.Create(st).Error; err != nil {
		return err
	}
	for _, p := range parents {
		u, contact, err := resolveRosterUser(ctx, tx, locked, "parent", p.Phone, repository.UserProfileDefaults{Nickname: p.Name, IDCardNumber: strings.TrimSpace(p.IDCardNumber)}, true, p.ParentUserID)
		if err != nil {
			return err
		}
		if contact != nil {
			profile := domain.ParentProfile{UserID: u.ID, KindergartenID: kindergartenID, RealName: strings.TrimSpace(p.Name), Status: 1}
			if err := tx.Create(&profile).Error; err != nil {
				return err
			}
			if err := registrationAudit(ctx, tx, kindergartenID, adminUserID, ip, ua, contact); err != nil {
				return err
			}
		} else if locked.AppChannel == domain.AppChannelDedicated {
			if err := repository.NewDedicatedContactRepo(tx).Touch(ctx, kindergartenID, "parent", u.ID); err != nil {
				return err
			}
			actor := SupportActor{Kind: SupportActorAdmin, KindergartenID: kindergartenID, AdminUserID: adminUserID, IP: ip, UserAgent: ua}
			if err := contactAudit(ctx, tx, actor, "parent", u.ID, "link_child", fmt.Sprintf("student_id=%d", st.ID)); err != nil {
				return err
			}
		}
		ur, err := repository.NewUserRoleRepo(tx).FindParentInKindergarten(ctx, u.ID, kindergartenID)
		if err != nil {
			return err
		}
		if ur == nil {
			kid := kindergartenID
			nur := &domain.UserRole{
				UserID:           u.ID,
				Role:             "parent",
				KindergartenID:   &kid,
				KindergartenName: kg.Name,
			}
			if err := tx.Create(nur).Error; err != nil {
				return err
			}
		}
		sp := &domain.StudentParent{
			StudentID: st.ID,
			UserID:    u.ID,
			Relation:  domain.ParentRelation(p.Relation),
			IsPrimary: p.IsPrimary,
		}
		if err := tx.Create(sp).Error; err != nil {
			return err
		}
	}
	return nil
}

func (s *StudentService) CreateStudent(
	ctx context.Context,
	kindergartenID, userID uint64,
	req CreateStudentReq,
	ip, ua string,
) (*createStudentResp, error) {
	if kindergartenID == 0 {
		return nil, fmt.Errorf("NO_KINDERGARTEN")
	}
	cl, err := s.classes.FindByID(ctx, kindergartenID, req.ClassID)
	if err != nil {
		return nil, err
	}
	if cl == nil {
		return nil, fmt.Errorf("CLASS_NOT_FOUND")
	}
	bd, err := parseDate(req.Birthday)
	if err != nil {
		return nil, fmt.Errorf("INVALID_BIRTHDAY")
	}
	ed, err := parseDate(req.EnrollDate)
	if err != nil {
		return nil, fmt.Errorf("INVALID_ENROLL_DATE")
	}
	kg, err := s.kg.FindByID(ctx, kindergartenID)
	if err != nil {
		return nil, err
	}
	if kg == nil {
		return nil, fmt.Errorf("KINDERGARTEN_NOT_FOUND")
	}
	if err := validateParents(req.Parents, kg.AppChannel == domain.AppChannelDedicated); err != nil {
		return nil, err
	}
	st := &domain.Student{
		KindergartenID: kindergartenID,
		ClassID:        req.ClassID,
		Name:           req.Name,
		Gender:         req.Gender,
		Birthday:       bd,
		IDCardNumber:   req.IDCardNumber,
		Address:        req.Address,
		HealthNote:     req.HealthNote,
		EnrollDate:     ed,
		Status:         1,
	}
	err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		return s.persistStudentWithParentsInTx(ctx, tx, kindergartenID, userID, ip, ua, kg, st, req.Parents)
	})
	if err != nil {
		return nil, err
	}
	s.logOp(ctx, kindergartenID, userID, "students", "create", "student", st.ID,
		fmt.Sprintf(`{"name":%q,"student_no":%q}`, redact.Name(st.Name), redact.StudentNo(st.StudentNo)), ip, ua)
	return &createStudentResp{
		ID:        st.ID,
		StudentNo: st.StudentNo,
		CreatedAt: st.CreatedAt.UTC().Format(time.RFC3339),
	}, nil
}

// --- update ---

type UpdateStudentReq struct {
	Name       string `json:"name"`
	HealthNote string `json:"health_note"`
	Address    string `json:"address"`
	ClassID    uint64 `json:"class_id"`
}

type updateStudentResp struct {
	ID        uint64 `json:"id"`
	UpdatedAt string `json:"updated_at"`
}

// Serialize member revocation with student edits, imports and enrollment.
// This also avoids writing a stale whole Student over a concurrent status change.
func (s *StudentService) changeStudent(ctx context.Context, kgID, studentID uint64, deleting bool, change func(*gorm.DB, *domain.Student) (bool, error)) (*domain.Student, error) {
	var student domain.Student
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		kg, err := contactGarden(tx, kgID, true)
		if err != nil {
			return err
		}
		err = tx.Clauses(clause.Locking{Strength: "UPDATE"}).Where("kindergarten_id=? AND id=?", kgID, studentID).Take(&student).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return fmt.Errorf("NOT_FOUND")
		}
		if err != nil {
			return err
		}
		if deleting && kg.AppChannel == domain.AppChannelDedicated {
			if err := repository.NewDedicatedContactRepo(tx).TouchGuardians(ctx, kgID, []uint64{studentID}); err != nil {
				return err
			}
		}
		changed, err := change(tx, &student)
		if err != nil {
			return err
		}
		if changed && kg.AppChannel == domain.AppChannelDedicated {
			return repository.NewDedicatedContactRepo(tx).TouchGuardians(ctx, kgID, []uint64{studentID})
		}
		return nil
	})
	return &student, err
}

func (s *StudentService) UpdateStudent(ctx context.Context, kindergartenID, userID, studentID uint64, req UpdateStudentReq, ip, ua string) (*updateStudentResp, error) {
	st, err := s.changeStudent(ctx, kindergartenID, studentID, false, func(tx *gorm.DB, st *domain.Student) (bool, error) {
		name := strings.TrimSpace(req.Name)
		if name == "" {
			return false, fmt.Errorf("INVALID_NAME")
		}
		move := req.ClassID > 0 && req.ClassID != st.ClassID
		updates := map[string]any{"name": name, "address": req.Address, "health_note": req.HealthNote}
		if move {
			if err := repository.LockClassIDs(tx, kindergartenID, []uint64{req.ClassID}); err != nil {
				return false, err
			}
			updates["class_id"] = req.ClassID
		}
		return move, tx.Model(st).Updates(updates).Error
	})
	if err != nil {
		return nil, err
	}
	s.logOp(ctx, kindergartenID, userID, "students", "update", "student", st.ID,
		fmt.Sprintf(`{"name":%q,"class_id":%d}`, redact.Name(st.Name), st.ClassID), ip, ua)
	return &updateStudentResp{ID: st.ID, UpdatedAt: st.UpdatedAt.UTC().Format(time.RFC3339)}, nil
}

func (s *StudentService) DeleteStudent(ctx context.Context, kindergartenID, userID, studentID uint64, ip, ua string) error {
	st, err := s.changeStudent(ctx, kindergartenID, studentID, true, func(tx *gorm.DB, st *domain.Student) (bool, error) {
		repo := repository.NewStudentRepo(tx)
		if err := repo.UnscopedDeleteParentsByStudent(ctx, st.ID); err != nil {
			return false, err
		}
		if err := repo.UnscopedDeletePickupVerificationsByStudent(ctx, st.ID); err != nil {
			return false, err
		}
		if err := repo.UnscopedDeletePickupAuthsByStudent(ctx, st.ID); err != nil {
			return false, err
		}
		if err := repo.UnscopedDeletePickupQRCodesByStudent(ctx, st.ID); err != nil {
			return false, err
		}
		return false, repo.Delete(ctx, kindergartenID, st.ID)
	})
	if err != nil {
		return err
	}
	s.logOp(ctx, kindergartenID, userID, "students", "delete", "student", studentID,
		fmt.Sprintf(`{"name":%q,"student_no":%q}`, redact.Name(st.Name), redact.StudentNo(st.StudentNo)), ip, ua)
	return nil
}

type UpdateStudentStatusReq struct {
	Status int8   `json:"status"`
	Reason string `json:"reason"`
}

type UpdateStudentStatusResp struct {
	ID          uint64 `json:"id"`
	Status      int8   `json:"status"`
	StatusLabel string `json:"status_label"`
	UpdatedAt   string `json:"updated_at"`
}

func (s *StudentService) UpdateStudentStatus(ctx context.Context, kindergartenID, userID, studentID uint64, req UpdateStudentStatusReq, ip, ua string) (*UpdateStudentStatusResp, error) {
	st, err := s.changeStudent(ctx, kindergartenID, studentID, false, func(tx *gorm.DB, st *domain.Student) (bool, error) {
		if req.Status < 0 || req.Status > 3 {
			return false, fmt.Errorf("INVALID_STATUS")
		}
		if req.Status == st.Status {
			return false, nil
		}
		applyStudentStatusChange(st, req.Status, time.Now())
		return true, tx.Model(st).Updates(map[string]any{"status": st.Status, "status_changed_at": st.StatusChangedAt}).Error
	})
	if err != nil {
		return nil, err
	}
	detail := fmt.Sprintf(`{"status":%d,"reason":%q}`, req.Status, req.Reason)
	s.logOp(ctx, kindergartenID, userID, "students", "update_status", "student", st.ID, detail, ip, ua)
	return &UpdateStudentStatusResp{ID: st.ID, Status: st.Status, StatusLabel: statusLabel(st.Status), UpdatedAt: st.UpdatedAt.UTC().Format(time.RFC3339)}, nil
}

func genderLabel(g int8) string {
	switch g {
	case 1:
		return "男"
	case 2:
		return "女"
	default:
		return "未知"
	}
}

func parseGenderCell(s string) int8 {
	s = strings.TrimSpace(s)
	switch s {
	case "1", "男", "M", "m":
		return 1
	case "2", "女", "F", "f":
		return 2
	default:
		return 0
	}
}

func mustCell(row, col int) string {
	c, _ := excelize.CoordinatesToCellName(col, row)
	return c
}

// ExportStudentsXLSX 返回 xlsx 二进制与建议文件名（不含路径）。
func (s *StudentService) ExportStudentsXLSX(
	ctx context.Context,
	kindergartenID uint64,
	classID *uint64,
	status *int8,
) ([]byte, string, error) {
	if kindergartenID == 0 {
		return nil, "", fmt.Errorf("NO_KINDERGARTEN")
	}
	list, err := s.students.ListForExport(ctx, kindergartenID, classID, status)
	if err != nil {
		return nil, "", err
	}
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()
	sheet := "学生名册"
	if err := f.SetSheetName("Sheet1", sheet); err != nil {
		return nil, "", err
	}
	headers := []string{"学号", "姓名", "性别", "生日", "年龄", "班级", "状态", "入学日期"}
	for i, h := range headers {
		cell, _ := excelize.CoordinatesToCellName(i+1, 1)
		_ = f.SetCellValue(sheet, cell, h)
	}
	ref := time.Now()
	for i, stu := range list {
		row := i + 2
		cn := ""
		if stu.Class != nil {
			cn = stu.Class.Name
		}
		bd := ""
		if !stu.Birthday.IsZero() {
			bd = stu.Birthday.Format("2006-01-02")
		}
		ed := ""
		if !stu.EnrollDate.IsZero() {
			ed = stu.EnrollDate.Format("2006-01-02")
		}
		_ = f.SetCellValue(sheet, mustCell(row, 1), stu.StudentNo)
		_ = f.SetCellValue(sheet, mustCell(row, 2), stu.Name)
		_ = f.SetCellValue(sheet, mustCell(row, 3), genderLabel(stu.Gender))
		_ = f.SetCellValue(sheet, mustCell(row, 4), bd)
		_ = f.SetCellValue(sheet, mustCell(row, 5), ageCN(stu.Birthday, ref))
		_ = f.SetCellValue(sheet, mustCell(row, 6), cn)
		_ = f.SetCellValue(sheet, mustCell(row, 7), statusLabel(stu.Status))
		_ = f.SetCellValue(sheet, mustCell(row, 8), ed)
	}
	buf, err := f.WriteToBuffer()
	if err != nil {
		return nil, "", err
	}
	fn := fmt.Sprintf("students_export_%s.xlsx", time.Now().Format("20060102_150405"))
	return buf.Bytes(), fn, nil
}

// ImportFailDetail 导入失败行说明（与 admin 规格一致）。
type ImportFailDetail struct {
	Row    int    `json:"row"`
	Name   string `json:"name"`
	Reason string `json:"reason"`
}

// ImportStudentsResult 批量导入结果。
type ImportStudentsResult struct {
	Total        int                `json:"total"`
	SuccessCount int                `json:"success_count"`
	FailCount    int                `json:"fail_count"`
	FailDetails  []ImportFailDetail `json:"fail_details"`
}

// Keep the calendar date as entered, even for a timestamp with a time
// zone. Excel's localized short-date display may drop the century. Decode
// the stored serial only for a date-formatted cell, never a bare number.
func importedBirthday(f *excelize.File, sheet string, row int, value, today string) (time.Time, error) {
	invalid := errors.New("invalid spreadsheet birthday")
	date, err := parseDate(value)
	if err != nil {
		axis := mustCell(row, 5)
		typ, err := f.GetCellType(sheet, axis)
		if err != nil || (typ != excelize.CellTypeNumber && typ != excelize.CellTypeUnset) {
			return time.Time{}, invalid
		}
		styleID, err := f.GetCellStyle(sheet, axis)
		if err != nil {
			return time.Time{}, invalid
		}
		style, err := f.GetStyle(styleID)
		if err != nil || style == nil {
			return time.Time{}, invalid
		}
		switch style.NumFmt {
		case 14, 15, 22: // Excel built-in dates that include year, month and day
		default:
			return time.Time{}, invalid
		}
		raw, err := f.GetCellValue(sheet, axis, excelize.Options{RawCellValue: true})
		if err != nil {
			return time.Time{}, invalid
		}
		n, err := strconv.ParseFloat(raw, 64)
		if err != nil || !(n >= 1 && n < 2958466) {
			return time.Time{}, invalid
		}
		props, err := f.GetWorkbookProps()
		if err != nil {
			return time.Time{}, invalid
		}
		mac := props.Date1904 != nil && *props.Date1904
		if !mac && int(n) == 60 { // Excel's fictitious 1900-02-29
			return time.Time{}, invalid
		}
		date, err = excelize.ExcelDateToTime(n, mac)
		if err != nil {
			return time.Time{}, invalid
		}
	}
	day := date.Format(time.DateOnly)
	if date.Year() < 1000 || date.Year() > 9999 || day > today {
		return time.Time{}, invalid
	}
	return time.ParseInLocation(time.DateOnly, day, time.Local)
}

// ImportStudentsExcel 解析 .xlsx：列 姓名、班级、家长手机；可选列 性别、生日。首行可为表头（首格含「姓名」则跳过）。
func (s *StudentService) ImportStudentsExcel(
	ctx context.Context,
	kindergartenID, userID uint64,
	fileBytes []byte,
	ip, ua string,
) (*ImportStudentsResult, error) {
	if kindergartenID == 0 {
		return nil, fmt.Errorf("NO_KINDERGARTEN")
	}
	kg, err := s.kg.FindByID(ctx, kindergartenID)
	if err != nil {
		return nil, err
	}
	if kg == nil {
		return nil, fmt.Errorf("KINDERGARTEN_NOT_FOUND")
	}
	f, err := excelize.OpenReader(bytes.NewReader(fileBytes))
	if err != nil {
		return nil, fmt.Errorf("INVALID_FILE")
	}
	defer func() { _ = f.Close() }()
	sheet := f.GetSheetName(0)
	rows, err := f.GetRows(sheet)
	if err != nil {
		return nil, err
	}
	start := 0
	if len(rows) > 0 && len(rows[0]) > 0 && strings.Contains(strings.TrimSpace(rows[0][0]), "姓名") {
		start = 1
	}
	out := &ImportStudentsResult{FailDetails: []ImportFailDetail{}}
	enrollStr := time.Now().Format("2006-01-02")

	for i := start; i < len(rows); i++ {
		r := rows[i]
		if len(r) == 0 || (len(r) == 1 && strings.TrimSpace(r[0]) == "") {
			continue
		}
		excelRow := i + 1
		name := ""
		if len(r) > 0 {
			name = strings.TrimSpace(r[0])
		}
		className := ""
		if len(r) > 1 {
			className = strings.TrimSpace(r[1])
		}
		phone := ""
		if len(r) > 2 {
			phone = strings.TrimSpace(r[2])
		}
		if name == "" && className == "" && phone == "" {
			continue
		}
		out.Total++
		fail := func(reason string) {
			out.FailCount++
			out.FailDetails = append(out.FailDetails, ImportFailDetail{Row: excelRow, Name: name, Reason: reason})
		}
		if name == "" {
			fail("姓名不能为空")
			continue
		}
		if className == "" {
			fail("班级不能为空")
			continue
		}
		var existingID uint64
		if kg.AppChannel == domain.AppChannelDedicated {
			phone = domain.NormalizeDedicatedPhone(phone)
			if len(r) > 5 && strings.TrimSpace(r[5]) != "" {
				existingID, err = strconv.ParseUint(strings.TrimSpace(r[5]), 10, 64)
				if err != nil || existingID == 0 {
					fail("请核对园内家长 ID")
					continue
				}
			}
		}
		if !phoneReStudent.MatchString(phone) {
			fail("手机号格式错误")
			continue
		}
		cl, err := s.students.FindClassByName(ctx, kindergartenID, className)
		if err != nil {
			return nil, err
		}
		if cl == nil {
			fail("班级不存在")
			continue
		}
		gender := int8(0)
		if len(r) > 3 {
			gender = parseGenderCell(r[3])
		}
		var bd time.Time
		if len(r) > 4 && strings.TrimSpace(r[4]) != "" {
			bd, err = importedBirthday(f, sheet, excelRow, r[4], enrollStr)
			if err != nil {
				fail("生日格式错误")
				continue
			}
		}
		parentName := name + "家长"
		st := &domain.Student{
			KindergartenID: kindergartenID,
			ClassID:        cl.ID,
			Name:           name,
			Gender:         gender,
			Birthday:       bd,
			Status:         1,
		}
		if ed, e := parseDate(enrollStr); e == nil {
			st.EnrollDate = ed
		}
		parents := []createParentItem{{
			Name:         parentName,
			ParentUserID: existingID,
			Phone:        phone,
			Relation:     string(domain.RelationFather),
			IsPrimary:    true,
		}}
		err = s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
			return s.persistStudentWithParentsInTx(ctx, tx, kindergartenID, userID, ip, ua, kg, st, parents)
		})
		if err != nil {
			if errors.Is(err, ErrDedicatedContactReview) {
				fail("请核对本园家长 ID 与已确认手机号，或在家长详情关联孩子")
			} else {
				fail("保存失败")
			}
			continue
		}
		out.SuccessCount++
	}
	detail := fmt.Sprintf(`{"total":%d,"success":%d,"fail":%d}`, out.Total, out.SuccessCount, out.FailCount)
	s.logOp(ctx, kindergartenID, userID, "students", "import", "student", 0, detail, ip, ua)
	return out, nil
}

// IsStudentClientErr 业务校验类错误（4xx 提示）。
func IsStudentClientErr(err error) bool {
	if isContactError(err) {
		return true
	}
	if err == nil {
		return false
	}
	switch err.Error() {
	case "NO_KINDERGARTEN", "CLASS_NOT_FOUND", "INVALID_BIRTHDAY", "INVALID_ENROLL_DATE",
		"PARENTS_REQUIRED", "INVALID_PHONE", "INVALID_RELATION", "KINDERGARTEN_NOT_FOUND",
		"INVALID_STATUS", "INVALID_NAME", "DUPLICATE_PARENT_PHONE", "INVALID_FILE":
		return true
	default:
		return false
	}
}
