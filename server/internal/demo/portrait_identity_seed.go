package demo

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"time"

	"gorm.io/gorm"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
	"kindergarten-server/migrations"
)

// Both the service and the database must understand scoped contacts. Older
// releases share the service signature but create global phone accounts.
func requirePortraitContacts(tx *gorm.DB) error {
	const upgrade = "建立写实样板需要专属预录服务和第 27 号迁移，请先更新演示程序并执行迁移"
	if _, err := fs.Stat(migrations.FS, "00027_dedicated_contacts.sql"); err != nil {
		return errors.New(upgrade)
	}
	var applied bool
	if err := tx.Raw("SELECT is_applied FROM goose_db_version WHERE version_id = 27 ORDER BY id DESC LIMIT 1").Row().Scan(&applied); err != nil || !applied {
		return errors.New(upgrade)
	}
	return nil
}

// portraitEnrollment is used only once, in Initialize's transaction on an empty
// isolated database. It has neither a WeChat client nor a pair issuer and cannot open an application.
type portraitEnrollment struct {
	tx            *gorm.DB
	school, admin uint64
	members       PortraitMembers
	classes       *svc.ClassService
	teachers      *svc.TeacherService
	students      *svc.StudentService
	parents       *svc.ParentPortalService
	pickup        *svc.PickupService
}

const portraitAgent = "demo/portrait-init"
const portraitIP = "127.0.0.1"

func newPortraitEnrollment(tx *gorm.DB, k uint64) (*portraitEnrollment, error) {
	var admin d.UserRole
	if err := tx.Where("kindergarten_id=? AND role='admin'", k).First(&admin).Error; err != nil {
		return nil, err
	}
	classes, students := repo.NewClassRepo(tx), repo.NewStudentRepo(tx)
	users, roles := repo.NewUserRepo(tx), repo.NewUserRoleRepo(tx)
	kg, logs := repo.NewKindergartenRepo(tx), repo.NewOperationLogRepo(tx)
	pickup := repo.NewPickupRepo(tx)
	return &portraitEnrollment{
		tx: tx, school: k, admin: admin.UserID,
		classes:  svc.NewClassService(classes, roles, logs),
		teachers: svc.NewTeacherService(tx, repo.NewTeacherRepo(tx), classes, users, roles, kg, logs, repo.NewTeacherInvitationRepo(tx), nil, nil),
		students: svc.NewStudentService(tx, students, classes, users, roles, kg, logs),
		parents:  svc.NewParentPortalService(tx, repo.NewParentRepo(tx), roles, students, classes, pickup, nil, nil),
		pickup:   svc.NewPickupService(tx, pickup, students, classes, logs, nil),
	}, nil
}

func (e *portraitEnrollment) createClass(c *d.Class) error {
	row, err := e.classes.CreateClass(e.tx.Statement.Context, e.school, e.admin, svc.CreateClassReq{
		Name: c.Name, Grade: c.Grade, Capacity: c.Capacity, AcademicYear: c.AcademicYear,
	}, portraitIP, portraitAgent)
	if err != nil {
		return err
	}
	c.ID = row.ID
	return nil
}

// The service's class and parent item types are private. Use their usual
// request shape without introducing a second registration path.
func portraitRequestItems(v, dst any) error {
	b, err := json.Marshal(v)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, dst)
}

func (e *portraitEnrollment) createTeacher(teacher *d.User, class uint64, title d.TeacherTitle, joined time.Time) error {
	req := svc.CreateTeacherReq{
		RealName: teacher.Nickname, Nickname: teacher.Nickname, Phone: teacher.Phone,
		JoinDate: joined.Format(time.DateOnly),
	}
	if err := portraitRequestItems([]map[string]any{{"class_id": class, "title": title}}, &req.ClassAssignments); err != nil {
		return err
	}
	row, err := e.teachers.CreateTeacher(e.tx.Statement.Context, e.school, e.admin, req, portraitIP, portraitAgent)
	if err != nil {
		return err
	}
	teacher.ID = row.ID
	e.members.Teachers = append(e.members.Teachers, row.ID)
	return e.addPortrait(row.ID, teacher.Avatar)
}

// The dedicated roster service creates a new user with no global phone.
// Reject accidental fallback to a shared-account implementation.
func (e *portraitEnrollment) addPortrait(uid uint64, avatar string) error {
	q := e.tx.Model(&d.User{}).Where("id=? AND phone='' AND COALESCE(password_hash,'')=''", uid).Update("avatar", avatar)
	if q.Error != nil {
		return q.Error
	}
	if q.RowsAffected != 1 {
		return ErrGuard
	}
	return nil
}

type portraitParent struct {
	Name     string `json:"name"`
	Phone    string `json:"phone"`
	Relation string `json:"relation"`
	Primary  bool   `json:"is_primary"`
	Avatar   string `json:"-"`
}

func portraitRelations(n int) []d.ParentRelation {
	if n == 1 || n == 2 {
		return []d.ParentRelation{d.RelationFather}
	}
	if n >= 4 && n%2 == 1 {
		return []d.ParentRelation{d.RelationMother, d.RelationFather}
	}
	return []d.ParentRelation{d.RelationMother}
}

func portraitFamily(name string, n int, base string) []portraitParent {
	family := make([]portraitParent, 0, 2)
	for p, rel := range portraitRelations(n) {
		label := "妈妈"
		if rel == d.RelationFather {
			label = "爸爸"
		}
		avatar := asset(base, 150+2*n+p)
		if n < 4 {
			avatar = portraitURL(base, fmt.Sprintf("P%d", n+1))
		}
		family = append(family, portraitParent{
			Name: name + label, Phone: fmt.Sprintf("13900003%03d", 2*n+p),
			Relation: string(rel), Primary: p == 0, Avatar: avatar,
		})
	}
	return family
}

func (e *portraitEnrollment) createFamily(child *d.Student, n int, base string, now time.Time) (uint64, error) {
	req := svc.CreateStudentReq{
		Name: child.Name, Gender: child.Gender, ClassID: child.ClassID,
		Birthday: child.Birthday.Format(time.DateOnly), EnrollDate: child.EnrollDate.Format(time.DateOnly),
	}
	family := portraitFamily(child.Name, n, base)
	if err := portraitRequestItems(family, &req.Parents); err != nil {
		return 0, err
	}
	row, err := e.students.CreateStudent(e.tx.Statement.Context, e.school, e.admin, req, portraitIP, portraitAgent)
	if err != nil {
		return 0, err
	}
	child.ID = row.ID
	if err := e.tx.Model(&d.Student{}).Where("kindergarten_id=? AND id=?", e.school, child.ID).Update("avatar", child.Avatar).Error; err != nil {
		return 0, err
	}
	var links []d.StudentParent
	if err := e.tx.Where("student_id=?", child.ID).Order("is_primary DESC").Find(&links).Error; err != nil {
		return 0, err
	}
	if len(links) != len(family) {
		return 0, ErrGuard
	}
	ids := make([]uint64, len(links))
	for i, link := range links {
		if link.IsPrimary != family[i].Primary || string(link.Relation) != family[i].Relation {
			return 0, ErrGuard
		}
		if err := e.addPortrait(link.UserID, family[i].Avatar); err != nil {
			return 0, err
		}
		ids[i] = link.UserID
	}
	e.members.Parents = append(e.members.Parents, ids)
	primary := links[0].UserID
	return primary, e.authorizePickup(child.ID, primary, family[0], now)
}

func (e *portraitEnrollment) authorizePickup(sid, uid uint64, parent portraitParent, now time.Time) error {
	ctx := e.tx.Statement.Context
	pc, err := e.parents.ResolveContext(ctx, uid, e.school, &sid)
	if err != nil {
		return err
	}
	if pc.CurrentStudent == nil || pc.CurrentStudent.ID != sid {
		return ErrGuard
	}
	notify := false
	grant, err := e.parents.CreateAuthorizedPerson(ctx, pc, svc.CreateAuthorizedPersonInput{
		Name: parent.Name, Relation: parent.Relation, Phone: parent.Phone, NotifyOnPickup: &notify,
	})
	if err != nil {
		return err
	}
	id, ok := grant["id"].(uint64)
	if !ok || id == 0 {
		return ErrGuard
	}
	if _, err = e.pickup.AuditPickupAuthorization(ctx, e.school, e.admin, id, svc.AuditPickupAuthReq{
		Action: "approve", Remark: "虚构演示家庭，供历史接送记录使用",
	}, portraitIP, portraitAgent); err != nil {
		return err
	}
	// Only this new fixture needs dates preceding the historical attendance.
	// The operational audit retains the actual creation and approval time.
	at := now.AddDate(0, -2, 0)
	q := e.tx.Model(&d.PickupAuthorization{}).
		Where("id=? AND student_id=? AND creator_id=? AND review_status=? AND status=1", id, sid, uid, d.PickupReviewApproved).
		UpdateColumns(map[string]any{"created_at": at, "audited_at": at.Add(time.Minute)})
	if q.Error != nil {
		return q.Error
	}
	if q.RowsAffected != 1 {
		return ErrGuard
	}
	return nil
}
