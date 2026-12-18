package demo

import (
	"fmt"
	"gorm.io/gorm"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
	"time"
)

func holidays(tx *gorm.DB, k uint64, day time.Time) (map[string]bool, error) {
	var events []d.CalendarEvent
	err := tx.Where("kindergarten_id=? AND event_type=? AND status=? AND event_date BETWEEN ? AND ?", k, d.EventTypeHoliday, d.CalendarStatusPublished, day.AddDate(0, 0, -30), day.AddDate(0, 0, 31)).Find(&events).Error
	off := map[string]bool{}
	for _, v := range events {
		off[v.EventDate.Format(time.DateOnly)] = true
	}
	return off, err
}
func schoolDay(t time.Time, off map[string]bool) bool {
	return t.Weekday() != time.Saturday && t.Weekday() != time.Sunday && !off[t.Format(time.DateOnly)]
}
func prepare(tx *gorm.DB, r Roster, run RunLog, day time.Time) error {
	k := run.School
	off, err := holidays(tx, k, day)
	if err != nil {
		return err
	}
	var items []Item
	if err = tx.Table("demo_items").Where("school=?", k).Find(&items).Error; err != nil {
		return err
	}
	slots := map[string]uint64{}
	for _, it := range items {
		slots[it.Slot] = it.RecordID
	}
	save := func(slot string, id uint64) error {
		return tx.Table("demo_items").Create(&Item{School: k, RunID: run.ID, Slot: slot, RecordID: id}).Error
	}
	g := r.Groups[0]
	for _, group := range r.Groups {
		var n int64
		if err = tx.Model(&d.Student{}).Where("id IN ? AND class_id=? AND kindergarten_id=? AND status=1", group.Students, group.Class, k).Count(&n).Error; err != nil {
			return err
		}
		if int(n) != len(group.Students) {
			return ErrGuard
		}
		if err = tx.Model(&d.ClassTeacher{}).Where("class_id=? AND user_id=? AND status=1", group.Class, group.Teacher).Count(&n).Error; err != nil {
			return err
		}
		if n != 1 {
			return ErrGuard
		}
	}
	var family int64
	if err = tx.Model(&d.StudentParent{}).Where("student_id=? AND user_id=?", g.Students[0], r.Parent).Count(&family).Error; err != nil {
		return err
	}
	if family != 1 {
		return ErrGuard
	}
	if run.Action == "prepare" {
		for i := -29; i <= 0; i++ {
			t := day.AddDate(0, 0, i)
			key := "day/" + t.Format(time.DateOnly)
			if !schoolDay(t, off) || slots[key] > 0 {
				continue
			}
			if err = daily(tx, k, r, t, run.CreatedAt); err != nil {
				return err
			}
			if err = save(key, run.ID); err != nil {
				return err
			}
		}
		monday := day.AddDate(0, 0, -(int(day.Weekday())+6)%7)
		key := "meal/" + monday.Format(time.DateOnly)
		if slots[key] == 0 {
			id, e := menu(tx, r, k, monday)
			if e != nil {
				return e
			}
			if err = save(key, id); err != nil {
				return err
			}
		}
	}
	ready, err := pending(tx, r, k, day)
	if err != nil {
		return err
	}
	for _, kind := range []string{"leave", "notice", "task"} {
		if ready[kind] || run.Action != "prepare" && kind != run.Action {
			continue
		}
		key := kind + "/" + day.Format(time.DateOnly)
		if run.Action == "prepare" && slots[key] > 0 {
			continue
		}
		if slots[key] > 0 {
			key += fmt.Sprintf("/%d", run.ID)
		}
		var id uint64
		switch kind {
		case "leave":
			for i := 1; i <= 30; i++ {
				date := day.AddDate(0, 0, i)
				if !schoolDay(date, off) {
					continue
				}
				var n int64
				if err = tx.Model(&d.LeaveRequest{}).Where("kindergarten_id=? AND student_id=? AND status IN (0,1) AND start_date<=? AND end_date>=?", k, g.Students[0], date, date).Count(&n).Error; err != nil {
					return err
				}
				if n > 0 {
					continue
				}
				leave := d.LeaveRequest{KindergartenID: k, ClassID: g.Class, StudentID: g.Students[0], ApplicantID: r.Parent, LeaveType: d.LeaveTypePersonal, Reason: "家中有事，请假一天。", StartDate: date, EndDate: date, Days: 1}
				if err = tx.Create(&leave).Error; err != nil {
					return err
				}
				id = leave.ID
				break
			}
			if id == 0 {
				return fmt.Errorf("未来 30 天没有可用请假日")
			}
		case "notice":
			notice := d.Notice{KindergartenID: k, ClassID: g.Class, CreatorID: g.Teacher, Category: d.NoticeCategoryActivity, Title: "自然角观察日", Content: "请和孩子一起挑选一片落叶，装进纸袋带到班级自然角。", NeedConfirm: true, Status: d.NoticeStatusPending}
			if err = tx.Create(&notice).Error; err != nil {
				return err
			}
			id = notice.ID
			if err = tx.Create(&d.NoticeTarget{KindergartenID: k, ClassID: g.Class, NoticeID: id}).Error; err != nil {
				return err
			}
			if err = tx.Create(&d.ContentAudit{KindergartenID: k, TargetType: d.AuditTargetNotice, TargetID: id, SubmitterID: g.Teacher}).Error; err != nil {
				return err
			}
		case "task":
			task := d.ParentTask{KindergartenID: k, ClassID: g.Class, CreatorID: g.Teacher, Title: "一起寻找叶片的形状", Description: "和孩子观察两种叶片，说说它们的不同。", Frequency: d.TaskFrequencyOnce, RecognitionRitual: d.TaskRitualSticker, StartDate: day, EndDate: day.AddDate(0, 0, 5), ActivityID: fmt.Sprintf("demo-%d", run.ID)}
			if err = tx.Create(&task).Error; err != nil {
				return err
			}
			id = task.ID
		}
		if err = save(key, id); err != nil {
			return err
		}
	}
	return nil
}

func pending(tx *gorm.DB, r Roster, k uint64, day time.Time) (map[string]bool, error) {
	g := r.Groups[0]
	available := map[string]bool{}
	for kind, q := range map[string]*gorm.DB{
		"leave":  tx.Model(&d.LeaveRequest{}).Where("student_id=? AND applicant_id=? AND status=0 AND start_date>=?", g.Students[0], r.Parent, day),
		"notice": tx.Model(&d.Notice{}).Where("creator_id=? AND status=?", g.Teacher, d.NoticeStatusPending),
		"task":   tx.Model(&d.ParentTask{}).Where("creator_id=? AND status=1 AND start_date<=? AND end_date>=? AND id NOT IN (?)", g.Teacher, day, day, tx.Model(&d.TaskCheckIn{}).Select("task_id").Where("student_id=? AND withdrawn_at IS NULL", g.Students[0])),
	} {
		ids := tx.Table("demo_items").Select("record_id").Where("school=? AND slot LIKE ?", k, kind+"/%")
		var n int64
		if err := q.Where("kindergarten_id=? AND class_id=? AND id IN (?)", k, g.Class, ids).Count(&n).Error; err != nil {
			return nil, err
		}
		available[kind] = n > 0
	}
	return available, nil
}

func daily(tx *gorm.DB, k uint64, r Roster, t, now time.Time) error {
	skip := map[uint64]bool{}
	var existing []uint64
	for _, q := range []*gorm.DB{
		tx.Unscoped().Model(&d.Attendance{}).Where("date=?", t),
		tx.Model(&d.LeaveRequest{}).Where("start_date<=? AND end_date>=? AND status=1", t, t),
		tx.Model(&d.PickupRecord{}).Where("date=?", t),
		tx.Model(&d.MorningHealthCheck{}).Where("date=?", t.Format(time.DateOnly)),
	} {
		if err := q.Where("kindergarten_id=?", k).Pluck("student_id", &existing).Error; err != nil {
			return err
		}
		for _, sid := range existing {
			skip[sid] = true
		}
	}
	rows := []d.Attendance{}
	var transfers []d.PickupRecord
	var grants []d.PickupAuthorization
	if err := tx.Where("student_id IN (?) AND status=1 AND allow_pickup=1 AND review_status=1", tx.Model(&d.Student{}).Select("id").Where("kindergarten_id=?", k)).Find(&grants).Error; err != nil {
		return err
	}
	authorized := map[uint64]d.PickupAuthorization{}
	for _, a := range grants {
		if a.CreatedAt.Before(t) && a.ValidAt(t) {
			authorized[a.StudentID] = a
		}
	}
	for _, g := range r.Groups {
		for j, id := range g.Students {
			if skip[id] {
				continue
			}
			at := t.Add(8*time.Hour + time.Duration(j)*time.Minute)
			if at.After(now) {
				at = now
			}
			row := d.Attendance{KindergartenID: k, ClassID: g.Class, StudentID: id, Date: t, Status: d.AttendancePresent, CheckInTime: &at, RecorderID: g.Teacher}
			row.CreatedAt = at
			rows = append(rows, row)
			drop := d.PickupRecord{KindergartenID: k, ClassID: g.Class, StudentID: id, Date: t, Type: d.PickupTypeDropOff, Method: d.PickupMethodManual, OperatorID: g.Teacher, RecordedAt: at}
			drop.CreatedAt = at
			transfers = append(transfers, drop)
			pickupAt := t.Add(16*time.Hour + time.Duration(10+j)*time.Minute)
			if grant, ok := authorized[id]; ok && pickupAt.Before(now) && grant.ValidAt(pickupAt) {
				pickup := drop
				pickup.Type = d.PickupTypePickUp
				pickup.RecordedAt = pickupAt
				pickup.CreatedAt = pickupAt
				pickup.PickupName = grant.Name
				pickup.PickupRelation = grant.Relation
				pickup.PickupPersonID = &grant.ID
				transfers = append(transfers, pickup)
			}
		}
	}
	if len(rows) > 0 {
		if err := tx.CreateInBatches(rows, 150).Error; err != nil {
			return err
		}
	}
	if len(transfers) > 0 {
		if err := tx.CreateInBatches(&transfers, 150).Error; err != nil {
			return err
		}
		var checks []d.MorningHealthCheck
		for _, p := range transfers {
			if p.Type != d.PickupTypeDropOff {
				continue
			}
			temp := 36.3 + float64(p.StudentID%5)/10
			check := d.MorningHealthCheck{KindergartenID: k, ClassID: p.ClassID, StudentID: p.StudentID, PickupRecordID: p.ID, Date: t.Format(time.DateOnly), CheckStatus: d.HealthCheckCompleted, Temperature: &temp, OperatorID: &p.OperatorID}
			check.CreatedAt = p.RecordedAt
			checks = append(checks, check)
		}
		if err := tx.CreateInBatches(&checks, 150).Error; err != nil {
			return err
		}
	}
	g := r.Groups[0]
	stories := []string{"孩子们用三角形和长方形搭起了小房子，还为小鸟留了一扇窗。", "小小园丁给新芽浇水，轮流观察叶片的颜色。", "今天我们用彩纸拼出一朵向日葵，试着数了数花瓣。"}
	n := t.YearDay() % len(stories)
	log := d.GrowthDailyLog{KindergartenID: k, ClassID: g.Class, CreatorID: g.Teacher, Date: t, Content: stories[n], PerformanceTags: "[]", TargetType: 1, SyncToFeed: true}
	at := t.Add(15 * time.Hour)
	if at.After(now) {
		at = now
	}
	log.CreatedAt = at
	if err := tx.Create(&log).Error; err != nil {
		return err
	}
	url := asset(r.Base, 400+n)
	media := d.GrowthMedia{KindergartenID: k, ClassID: g.Class, UploaderID: g.Teacher, LogID: &log.ID, FileURL: url, ThumbURL: url, FileName: "自然课.png", FileType: "image"}
	media.CreatedAt = at
	if err := tx.Create(&media).Error; err != nil {
		return err
	}
	var reviewer d.UserRole
	if err := tx.Where("kindergarten_id=? AND role='admin'", k).First(&reviewer).Error; err != nil {
		return err
	}
	audit := d.ContentAudit{KindergartenID: k, TargetType: d.AuditTargetGrowth, TargetID: log.ID, SubmitterID: g.Teacher, Status: d.AuditStatusApproved, ReviewedAt: &at, ReviewerID: &reviewer.UserID}
	audit.CreatedAt = at
	return tx.Create(&audit).Error
}

func menu(tx *gorm.DB, r Roster, k uint64, start time.Time) (uint64, error) {
	years, classes := repo.NewAcademicYearRepo(tx), repo.NewClassRepo(tx)
	plans := svc.NewDietPlanService(repo.NewDietPlanRepo(tx), repo.NewDietTemplateRepo(tx), repo.NewDietFoodRepo(tx), classes, years, repo.NewDietDriRepo(tx), svc.NewDietGroupObjectService(repo.NewDietGroupObjectRepo(tx), years, classes))
	_, week := start.ISOWeek()
	p, err := plans.CreatePlan(tx.Statement.Context, k, svc.DietPlanCreateInput{Name: fmt.Sprintf("阳光食谱 · 第%d周", week), AcademicYearID: r.Year, GroupObjectID: r.Diet, StartDate: start.Format(time.DateOnly), EndDate: start.AddDate(0, 0, 6).Format(time.DateOnly), WeekOfYear: week, CreatedMethod: d.DietPlanCreatedByCustom})
	if err != nil {
		return 0, err
	}
	var foods []d.Food
	for _, name := range []string{"小米", "大米", "燕麦", "玉米", "面粉", "苹果", "梨", "香蕉", "橙子", "火龙果"} {
		category := "谷类及制品"
		if len(foods) >= 5 {
			category = "水果类及制品"
		}
		var root, leaf d.FoodCategory
		if err = tx.Where("name=? AND level=1", category).First(&root).Error; err != nil {
			return 0, err
		}
		if err = tx.Where("parent_id=? AND level=2", root.ID).First(&leaf).Error; err != nil {
			return 0, err
		}
		food := d.Food{KindergartenID: k, Name: name, CategoryID: leaf.ID, EdiblePercent: 100, Source: d.DietFoodSourceCustom}
		if err = tx.Where("kindergarten_id=? AND name=?", k, name).FirstOrCreate(&food).Error; err != nil {
			return 0, err
		}
		foods = append(foods, food)
	}
	var lines []svc.DietPlanItemInput
	for i := 0; i < 5; i++ {
		for j, m := range []d.DietMealKey{d.DietMealBreakfast, d.DietMealLunch, d.DietMealAfternoonSnack} {
			idx := []int{i, (i + 2) % 5, i + 5}[j]
			lines = append(lines, svc.DietPlanItemInput{Date: start.AddDate(0, 0, i).Format(time.DateOnly), MealKey: m, FoodID: foods[idx].ID, RecipeName: []string{"小米粥", "米饭", "燕麦粥", "蒸玉米", "小馒头", "苹果切片", "雪梨", "香蕉", "甜橙", "火龙果"}[idx], Grams: []float64{30, 60, 80}[j]})
		}
	}
	_, err = plans.SavePlan(tx.Statement.Context, k, p.ID, svc.DietPlanSaveInput{Items: lines})
	return p.ID, err
}
