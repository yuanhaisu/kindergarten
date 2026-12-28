package demo

import (
	"gorm.io/gorm"
	d "kindergarten-server/internal/domain"
	"time"
)

func inspect(tx *gorm.DB, r Roster, k uint64, day time.Time, out *Report, asOf ...time.Time) error {
	g := r.Groups[0]
	off, err := holidays(tx, k, day)
	if err != nil {
		return err
	}
	var binding, staff, media int64
	for dest, q := range map[*int64]*gorm.DB{
		&out.Classes:    tx.Model(&d.Class{}).Where("kindergarten_id=? AND status=1", k),
		&out.Students:   tx.Model(&d.Student{}).Where("kindergarten_id=? AND status=1", k),
		&out.Parents:    tx.Model(&d.ParentProfile{}).Where("kindergarten_id=? AND status=1", k),
		&out.Teachers:   tx.Model(&d.TeacherProfile{}).Where("kindergarten_id=? AND status=1", k),
		&out.Attendance: tx.Model(&d.Attendance{}).Where("kindergarten_id=? AND date=?", k, day),
		&binding:        tx.Model(&d.StudentParent{}).Where("student_id=? AND user_id=?", g.Students[0], r.Parent),
		&staff:          tx.Model(&d.ClassTeacher{}).Where("class_id=? AND user_id=? AND status=1", g.Class, g.Teacher),
		&media:          tx.Model(&d.GrowthMedia{}).Where("kindergarten_id=? AND class_id=? AND file_url LIKE ?", k, g.Class, r.Base+"/demo-art/%"),
	} {
		if err = q.Count(dest).Error; err != nil {
			return err
		}
	}
	if binding != 1 || staff != 1 {
		out.Checks = append(out.Checks, "中一班师生或家庭关系异常")
	}
	due := true
	if r.Portrait {
		ok, err := portraitYearReady(tx, r, k, day)
		if err != nil {
			return err
		}
		if !ok {
			out.Checks = append(out.Checks, yearGuidance)
		}
		if len(asOf) > 0 {
			due = arrivalDue(day, asOf[0])
		} else {
			due = arrivalDue(day, time.Now())
		}
	}
	if out.Attendance == 0 && due && schoolDay(day, off) {
		out.Checks = append(out.Checks, "今天还没有考勤")
	}
	monday := day.AddDate(0, 0, -(int(day.Weekday())+6)%7)
	if r.Portrait && r.PortraitMembers != nil {
		present, e := monthlyClasses(tx, k, day)
		if e != nil {
			return e
		}
		n := 0
		for _, g := range r.Groups {
			if present[g.Class] {
				n++
			}
		}
		out.MonthlyClasses = &n
		complete, e := portraitMenuReady(tx, r, k, monday, off)
		if e != nil {
			return e
		}
		if !complete {
			out.Checks = append(out.Checks, "请复核本周食谱、供餐组及每天的早午餐和午点")
		}
	} else if !r.Portrait || servesMeals(monday, off) {
		var menu int64
		if err = tx.Model(&d.MealPlanItem{}).Where("kindergarten_id=? AND plan_id IN (?)", k, tx.Model(&d.MealPlan{}).Select("id").Where("kindergarten_id=? AND start_date=?", k, monday)).Count(&menu).Error; err != nil {
			return err
		}
		if menu == 0 {
			out.Checks = append(out.Checks, "本周缺少食谱")
		}
	}
	if media == 0 {
		out.Checks = append(out.Checks, "中一班缺少成长配图")
	}
	if r.LeaveParent != 0 {
		if err := inspectRehearsal(tx, r, k, day, out); err != nil {
			return err
		}
		if !r.Portrait {
			ready, e := storyReady(tx, r, k)
			if e != nil {
				return e
			}
			if !ready {
				out.Checks = append(out.Checks, "请复核七日故事的发布状态和接收家庭")
			}
		}
	}
	p, err := pending(tx, r, k, day, out)
	if err != nil {
		return err
	}
	out.Leave, out.Notice, out.Task = p["leave"], p["notice"], p["task"]
	return nil
}
