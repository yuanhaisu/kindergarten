package demo

import (
	"fmt"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
)

// The operator sees the fictional cast slot and date, never a family's
// reason, emergency contact, attachment, or reviewer.
type PortraitLeave struct {
	Child, Date        string
	Expired, Preserved int
}

var leaveReasons = [...]string{
	"和家人一起回老家，先向老师请一天假。",
	"家中有事，请假一天。",
	"家里安排了一次短途出行，请一天事假。",
	"要和家人去外地看望长辈，这天请假。",
	"家里这天要搬家，向老师请一天假。",
	"家人约好去办证件，请一天事假。",
}

func leaveRole(r Roster, l d.LeaveRequest) int {
	if r.PortraitMembers == nil || len(r.PortraitMembers.Parents) < len(leaveReasons) || len(r.Groups) == 0 || len(r.Groups[0].Students) < len(leaveReasons) {
		return -1
	}
	for i := range leaveReasons {
		if l.StudentID == r.Groups[0].Students[i] && len(r.PortraitMembers.Parents[i]) > 0 && l.ApplicantID == r.PortraitMembers.Parents[i][0] {
			return i
		}
	}
	return -1
}

func portraitRequests(tx *gorm.DB, r Roster, k uint64, day time.Time, lock bool) (*PortraitLeave, []d.LeaveRequest, error) {
	ids := tx.Table("demo_items").Select("record_id").Where("school=? AND slot LIKE 'leave/%'", k)
	q := tx.Where("kindergarten_id=? AND class_id=? AND status=? AND id IN (?)", k, r.Groups[0].Class, d.LeaveStatusPending, ids)
	if lock {
		q = q.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	var requests []d.LeaveRequest
	if err := q.Order("start_date,id").Find(&requests).Error; err != nil {
		return nil, nil, err
	}
	status := &PortraitLeave{}
	if len(requests) == 0 {
		return status, nil, nil
	}
	off, e := holidays(tx, k, day)
	if e != nil {
		return nil, nil, e
	}
	var items []Item
	if e = tx.Table("demo_items").Where("school=? AND slot LIKE 'leave/%'", k).Find(&items).Error; e != nil {
		return nil, nil, e
	}
	slots := map[string]uint64{}
	for _, item := range items {
		slots[item.Slot] = item.RecordID
	}
	last, e := lastLeaveDate(tx, r, k)
	if e != nil {
		return nil, nil, e
	}
	var original []d.LeaveRequest
	for _, l := range requests {
		i := leaveRole(r, l)
		if i < 0 {
			return nil, nil, ErrGuard
		}
		previous := l.StartDate.Before(day)
		if previous {
			status.Expired++
		}
		if !unchangedRequest(l, i, slots) {
			status.Preserved++
			continue
		}
		var files int64
		if e = tx.Model(&d.LeaveAttachment{}).Where("leave_id=?", l.ID).Count(&files).Error; e != nil {
			return nil, nil, e
		}
		if files > 0 {
			status.Preserved++
			continue
		}
		if previous {
			original = append(original, l)
			continue
		}
		if !schoolDay(l.StartDate, off) || l.StartDate.After(day.AddDate(0, 0, 30)) || l.StartDate.After(last) {
			status.Preserved++
			continue
		}
		if status.Child == "" {
			status.Child = fmt.Sprintf("K%d", i+1)
			status.Date = l.StartDate.In(zone).Format(time.DateOnly)
		}
		original = append(original, l)
	}
	return status, original, nil
}

// A normal prepare never rolls an unhandled request forward. An explicit
// restore may withdraw only a pristine, dated fixture from this very pack.
func unchangedRequest(l d.LeaveRequest, i int, slots map[string]uint64) bool {
	return i >= 0 && i < len(leaveReasons) && l.ID != 0 && l.Status == d.LeaveStatusPending &&
		slots[datedLeaveKey(l.StartDate, l.ID)] == l.ID &&
		l.CreatedAt.Equal(l.UpdatedAt) && l.StartDate.Equal(l.EndDate) && l.Days == 1 &&
		l.LeaveType == d.LeaveTypePersonal && l.Reason == leaveReasons[i] &&
		l.EmergencyContact == "" && l.ReviewerID == nil && l.ReviewedAt == nil && l.ReviewRemark == ""
}

func datedLeaveKey(date time.Time, id uint64) string {
	return fmt.Sprintf("leave/v2/%s/%d", date.In(zone).Format(time.DateOnly), id)
}

func lastLeaveDate(tx *gorm.DB, r Roster, k uint64) (time.Time, error) {
	var year d.AcademicYear
	if err := tx.Select("semester_spring_end").Where("id=? AND kindergarten_id=?", r.Year, k).Take(&year).Error; err != nil {
		return time.Time{}, err
	}
	return time.ParseInLocation(time.DateOnly, year.SemesterSpringEnd, zone)
}

// The first walkthrough follows K2. Continue from the last registered
// request, even when the next demonstration is several weeks later.
func nextLeaveFamily(tx *gorm.DB, r Roster, k uint64) (int, error) {
	var rows []d.LeaveRequest
	ids := tx.Table("demo_items").Select("record_id").Where("school=? AND slot LIKE 'leave/%'", k)
	if err := tx.Select("student_id,applicant_id").Where("kindergarten_id=? AND class_id=? AND id IN (?)", k, r.Groups[0].Class, ids).Order("id DESC").Limit(1).Find(&rows).Error; err != nil {
		return 0, err
	}
	if len(rows) == 0 {
		return 1, nil
	}
	prev := leaveRole(r, rows[0])
	if prev < 0 {
		return 0, ErrGuard
	}
	return (prev + 1) % len(leaveReasons), nil
}

// Schedule at most one case per day for the six families and one week
// between absences of a given child. Never consume an entire month for K2.
func findLeaveDay(r Roster, day, last time.Time, first int, off map[string]bool, booked []d.LeaveRequest) (int, time.Time) {
	for n := 1; n <= 30; n++ {
		date := day.AddDate(0, 0, n)
		if date.After(last) {
			break
		}
		if !schoolDay(date, off) {
			continue
		}
		for j := range leaveReasons {
			i := (first + j) % len(leaveReasons)
			eligible := true
			for _, l := range booked {
				if !date.Before(l.StartDate) && !date.After(l.EndDate) ||
					l.StudentID == r.Groups[0].Students[i] && date.After(l.StartDate.AddDate(0, 0, -7)) && date.Before(l.EndDate.AddDate(0, 0, 7)) {
					eligible = false
					break
				}
			}
			if eligible {
				return i, date
			}
		}
	}
	return -1, time.Time{}
}

func seedPortraitLeave(tx *gorm.DB, r Roster, run RunLog, day time.Time, off map[string]bool, slots map[string]uint64, save func(string, uint64) error) error {
	if run.Action == "prepare" {
		for slot := range slots {
			if strings.HasPrefix(slot, "leave/") {
				return nil
			}
		}
	} else if run.Action != "leave" {
		return ErrGuard
	}
	k, g := run.School, r.Groups[0]
	if len(g.Students) < len(leaveReasons) || r.PortraitMembers == nil || len(r.PortraitMembers.Parents) < len(leaveReasons) {
		return ErrGuard
	}
	status, rows, err := portraitRequests(tx, r, k, day, true)
	if err != nil || status.Child != "" {
		return err
	}
	p := svc.NewParentPortalService(tx, repo.NewParentRepo(tx), repo.NewUserRoleRepo(tx), repo.NewStudentRepo(tx), repo.NewClassRepo(tx), nil, nil, nil)
	ctx := tx.Statement.Context
	for _, l := range rows {
		if !l.StartDate.Before(day) || !unchangedRequest(l, leaveRole(r, l), slots) {
			continue
		}
		pc, e := p.ResolveStudentProfileContext(ctx, l.ApplicantID, k, &l.StudentID)
		if e != nil || pc.CurrentStudent == nil || pc.CurrentStudent.ClassID != g.Class {
			return ErrGuard
		}
		if err = p.CancelLeave(ctx, pc, l.ID); err != nil {
			return err
		}
		if err = save(fmt.Sprintf("leave-closed/v2/%d", l.ID), l.ID); err != nil {
			return err
		}
	}
	var booked []d.LeaveRequest
	if err = tx.Where("kindergarten_id=? AND student_id IN ? AND status IN ? AND end_date>=? AND start_date<=?", k, g.Students[:len(leaveReasons)], []d.LeaveStatus{d.LeaveStatusPending, d.LeaveStatusApproved}, day.AddDate(0, 0, -6), day.AddDate(0, 0, 36)).Find(&booked).Error; err != nil {
		return err
	}
	last, err := lastLeaveDate(tx, r, k)
	if err != nil {
		return err
	}
	first, err := nextLeaveFamily(tx, r, k)
	if err != nil {
		return err
	}
	i, date := findLeaveDay(r, day, last, first, off, booked)
	if i < 0 {
		if run.Action == "prepare" {
			return nil
		}
		return fmt.Errorf("%w：未来 30 天没有合适的在园日，请保留原审批记录，改用其他场景", ErrConflict)
	}
	if len(r.PortraitMembers.Parents[i]) == 0 {
		return ErrGuard
	}
	sid := g.Students[i]
	pc, err := p.ResolveStudentProfileContext(ctx, r.PortraitMembers.Parents[i][0], k, &sid)
	if err != nil || pc.CurrentStudent == nil || pc.CurrentStudent.ClassID != g.Class {
		return ErrGuard
	}
	s := date.Format(time.DateOnly)
	created, err := p.CreateLeave(ctx, pc, svc.ParentLeaveInput{StudentID: sid, LeaveType: d.LeaveTypePersonal, Reason: leaveReasons[i], StartDate: s, EndDate: s, Days: 1})
	if err != nil {
		return err
	}
	id, ok := created["id"].(uint64)
	if !ok || id == 0 {
		return ErrGuard
	}
	return save(datedLeaveKey(date, id), id)
}
