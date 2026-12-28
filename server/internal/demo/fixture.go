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
	if r.Portrait {
		ok, err := portraitYearReady(tx, r, k, day)
		if err != nil {
			return err
		}
		if !ok {
			return fmt.Errorf("%w：%s", ErrConflict, yearGuidance)
		}
	}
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
		if err := tx.Table("demo_items").Create(&Item{School: k, RunID: run.ID, Slot: slot, RecordID: id}).Error; err != nil {
			return err
		}
		slots[slot] = id
		return nil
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
	child, applicant, err := leaveFamily(tx, r, k)
	if err != nil {
		return err
	}
	if run.Action == "reply" {
		return restorePortraitReply(tx, r, run, day, slots, save)
	}
	if run.Action == "refresh" {
		if !r.Portrait {
			return ErrGuard
		}
		if err = seedPortraitExtra(tx, r, run, slots, save); err != nil {
			return err
		}
		ok, e := portraitReady(tx, r, k)
		if e != nil {
			return e
		}
		if !ok {
			return ErrGuard
		}
		if _, _, err = portraitCopy(tx, r, k, true); err != nil {
			return err
		}
		return nil
	}
	if run.Action == "prepare" {
		var pickups map[uint64]*pickupFamily
		for i := -29; i <= 0; i++ {
			t := day.AddDate(0, 0, i)
			key := "day/" + t.Format(time.DateOnly)
			if !schoolDay(t, off) || r.Portrait && !arrivalDue(t, run.CreatedAt) {
				continue
			}
			if slots[key] > 0 {
				if r.Portrait {
					if err = finishPortraitPickups(tx, r, run, t, slots, save); err != nil {
						return err
					}
				}
				continue
			}
			if pickups == nil {
				if pickups, err = loadPickupFamilies(tx, k); err != nil {
					return err
				}
			}
			if err = daily(tx, r, t, run, pickups); err != nil {
				return err
			}
			if err = save(key, run.ID); err != nil {
				return err
			}
		}
		if r.LeaveParent != 0 && !r.Portrait {
			if err = seedStory(tx, r, run, day, off, slots, save); err != nil {
				return err
			}
		}
		monday := day.AddDate(0, 0, -(int(day.Weekday())+6)%7)
		key := "meal/" + monday.Format(time.DateOnly)
		if slots[key] == 0 && (!r.Portrait || servesMeals(monday, off)) {
			id, e := menu(tx, r, k, monday, off)
			if e != nil {
				return e
			}
			if err = save(key, id); err != nil {
				return err
			}
		}
		if r.LeaveParent != 0 {
			if r.Portrait {
				if err = seedPortrait(tx, r, run, day, off, slots, save); err != nil {
					return err
				}
				if err = seedPortraitExtra(tx, r, run, slots, save); err != nil {
					return err
				}
				if err = seedPortraitTimetables(tx, r, run, slots, save); err != nil {
					return err
				}
				if err = seedPortraitNotes(tx, r, run, day, off, slots, save); err != nil {
					return err
				}
			} else {
				if err = seedRehearsalGrowth(tx, r, run, day, off, slots, save); err != nil {
					return err
				}
				if err = seedRehearsalMedia(tx, r, run, slots, save); err != nil {
					return err
				}
			}
			if err = seedRehearsalTasks(tx, r, run, day, slots, save); err != nil {
				return err
			}
			if err = upgradeSampleMenu(tx, r, k, monday, slots, save); err != nil {
				return err
			}
		}
	}
	ready, err := pending(tx, r, k, day, nil)
	if err != nil {
		return err
	}
	for _, kind := range []string{"leave", "notice", "task"} {
		if ready[kind] || run.Action != "prepare" && kind != run.Action {
			continue
		}
		if kind == "leave" && r.Portrait && r.PortraitMembers != nil {
			if err = seedPortraitLeave(tx, r, run, day, off, slots, save); err != nil {
				return err
			}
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
				if err = tx.Model(&d.LeaveRequest{}).Where("kindergarten_id=? AND student_id=? AND status IN (0,1) AND start_date<=? AND end_date>=?", k, child, date, date).Count(&n).Error; err != nil {
					return err
				}
				if n > 0 {
					continue
				}
				leave := d.LeaveRequest{KindergartenID: k, ClassID: g.Class, StudentID: child, ApplicantID: applicant, LeaveType: d.LeaveTypePersonal, Reason: "家中有事，请假一天。", StartDate: date, EndDate: date, Days: 1}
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
			if r.LeaveParent != 0 {
				notice.Title = "绘本地图分享日"
				notice.Content = "请孩子带上自己画的路线图，到绘本长廊和同伴交换地图，试一试能否找到喜欢的书。"
			}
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
			if r.LeaveParent != 0 {
				task.Title = "画一张家里的地图"
				task.Description = "请孩子画出从家门口到书架的路线。请家人照图走一走，记下孩子怎样解释转弯的地方。无需上传家庭照片或地址。"
				if r.Portrait {
					task.LearningLink = "我们在用图形和方向词向同伴说明自己走过的路线。"
				}
			}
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

func pending(tx *gorm.DB, r Roster, k uint64, day time.Time, out *Report) (map[string]bool, error) {
	g := r.Groups[0]
	child, applicant, err := leaveFamily(tx, r, k)
	if err != nil {
		return nil, err
	}
	available := map[string]bool{}
	used := tx.Model(&d.TaskCheckIn{}).Select("task_id").Where("student_id=?", g.Students[0])
	if r.Portrait {
		// A withdrawn once-only submission must not look like a fresh task.
		used = used.Unscoped()
	} else {
		used = used.Where("withdrawn_at IS NULL")
	}
	for kind, q := range map[string]*gorm.DB{
		"leave":  tx.Model(&d.LeaveRequest{}).Where("student_id=? AND applicant_id=? AND status=0 AND start_date>=?", child, applicant, day),
		"notice": tx.Model(&d.Notice{}).Where("creator_id=? AND status=?", g.Teacher, d.NoticeStatusPending),
		"task":   tx.Model(&d.ParentTask{}).Where("creator_id=? AND status=1 AND start_date<=? AND end_date>=? AND id NOT IN (?)", g.Teacher, day, day, used),
	} {
		if kind == "leave" && r.Portrait && r.PortraitMembers != nil {
			status, _, e := portraitRequests(tx, r, k, day, false)
			if e != nil {
				return nil, e
			}
			available[kind] = status.Child != ""
			if out != nil {
				out.LeavePreview = status
			}
			continue
		}
		ids := tx.Table("demo_items").Select("record_id").Where("school=? AND slot LIKE ?", k, kind+"/%")
		var n int64
		if err := q.Where("kindergarten_id=? AND class_id=? AND id IN (?)", k, g.Class, ids).Count(&n).Error; err != nil {
			return nil, err
		}
		available[kind] = n > 0
	}
	return available, nil
}

type pickupPrimary struct {
	StudentID, UserID uint64
	Relation          d.ParentRelation
	Name, Phone       string
}

type pickupFamily struct {
	primary   pickupPrimary
	dedicated bool
	grants    []d.PickupAuthorization
}

// Resolve the primary guardian once per preparation. A dedicated phone is
// scoped to this school and role and must never fall back to users.phone.
func loadPickupFamilies(tx *gorm.DB, k uint64) (map[uint64]*pickupFamily, error) {
	var school d.Kindergarten
	if err := tx.Select("id", "app_channel").First(&school, k).Error; err != nil {
		return nil, err
	}
	q := tx.Table("student_parents sp").
		Joins("JOIN students s ON s.id=sp.student_id AND s.status=1 AND s.deleted_at IS NULL").
		Joins("JOIN users u ON u.id=sp.user_id AND u.deleted_at IS NULL").
		Joins("JOIN parent_profiles pp ON pp.user_id=sp.user_id AND pp.kindergarten_id=s.kindergarten_id AND pp.status=1 AND pp.deleted_at IS NULL").
		Where("s.kindergarten_id=? AND sp.is_primary=1 AND sp.deleted_at IS NULL", k).
		Where("EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id=sp.user_id AND ur.kindergarten_id=s.kindergarten_id AND ur.role='parent' AND ur.deleted_at IS NULL)").
		Where("NOT EXISTS (SELECT 1 FROM student_parents p WHERE p.student_id=sp.student_id AND p.is_primary=1 AND p.deleted_at IS NULL AND p.id<>sp.id)")
	switch school.AppChannel {
	case d.AppChannelDedicated:
		q = q.Select("sp.student_id, sp.user_id, sp.relation, pp.real_name AS name, dc.phone").
			Joins("JOIN dedicated_contacts dc ON dc.kindergarten_id=s.kindergarten_id AND dc.user_id=sp.user_id AND dc.role='parent' AND dc.active=1 AND dc.confirmed=1 AND dc.auth_version>0").
			Where("u.phone=''")
	case d.AppChannelShared:
		q = q.Select("sp.student_id, sp.user_id, sp.relation, pp.real_name AS name, u.phone")
	default:
		return nil, ErrGuard
	}
	var parents []pickupPrimary
	if err := q.Scan(&parents).Error; err != nil {
		return nil, err
	}
	families := make(map[uint64]*pickupFamily, len(parents))
	for _, p := range parents {
		if _, duplicate := families[p.StudentID]; duplicate {
			families[p.StudentID] = nil
			continue
		}
		families[p.StudentID] = &pickupFamily{primary: p, dedicated: school.AppChannel == d.AppChannelDedicated}
	}
	var grants []d.PickupAuthorization
	if err := tx.Select("id, student_id, user_id, creator_id, name, phone, relation, status, allow_pickup, review_status, created_at, audited_at, expire_at").
		Where("student_id IN (?) AND status=1 AND allow_pickup=1 AND review_status=1", tx.Model(&d.Student{}).Select("id").Where("kindergarten_id=?", k)).Find(&grants).Error; err != nil {
		return nil, err
	}
	for _, grant := range grants {
		if family := families[grant.StudentID]; family != nil {
			family.grants = append(family.grants, grant)
		}
	}
	return families, nil
}

// Historical templates link the user's ID. Portal-created grants have no
// linked ID, so require the verified dedicated contact and exact name as well.
// Never choose a delegate or break a tie by database row order.
func (f *pickupFamily) uniquePickup(at time.Time) *d.PickupAuthorization {
	if f == nil {
		return nil
	}
	p := f.primary
	if p.StudentID == 0 || p.UserID == 0 || p.Name == "" || p.Phone == "" || !p.Relation.Valid() {
		return nil
	}
	var selected *d.PickupAuthorization
	for i := range f.grants {
		a := &f.grants[i]
		if a.ID == 0 || a.StudentID != p.StudentID || a.CreatorID != p.UserID || a.Relation != string(p.Relation) || a.Name != p.Name || a.Phone != p.Phone {
			continue
		}
		if (a.UserID == nil && !f.dedicated) || (a.UserID != nil && *a.UserID != p.UserID) {
			continue
		}
		if !a.ValidAt(at) || a.DeletedAt.Valid || a.CreatedAt.IsZero() || a.CreatedAt.After(at) ||
			a.AuditedAt == nil || a.AuditedAt.Before(a.CreatedAt) || a.AuditedAt.After(at) {
			continue
		}
		if selected != nil {
			return nil
		}
		selected = a
	}
	return selected
}

func daily(tx *gorm.DB, r Roster, t time.Time, run RunLog, pickups map[uint64]*pickupFamily) error {
	k, now := run.School, run.CreatedAt
	skip := map[uint64]bool{}
	var existing []uint64
	leave := tx.Model(&d.LeaveRequest{}).Where("start_date<=? AND end_date>=?", t, t)
	if r.Portrait {
		if err := skipManualHandoffs(tx, k, t, skip); err != nil {
			return err
		}
		var notEnrolled []uint64
		if err := tx.Model(&d.Student{}).Where("kindergarten_id=? AND (enroll_date IS NULL OR enroll_date>?)", k, t).Pluck("id", &notEnrolled).Error; err != nil {
			return err
		}
		for _, id := range notEnrolled {
			skip[id] = true
		}
		leave = leave.Where("status IN ?", []d.LeaveStatus{d.LeaveStatusPending, d.LeaveStatusApproved})
	} else {
		leave = leave.Where("status=?", d.LeaveStatusApproved)
	}
	for _, q := range []*gorm.DB{
		tx.Unscoped().Model(&d.Attendance{}).Where("date=?", t),
		leave,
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
	delayed := map[uint64]pendingPickup{}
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
			drop := d.PickupRecord{KindergartenID: k, ClassID: g.Class, StudentID: id, Date: t, Type: d.PickupTypeDropOff, Method: d.PickupMethodManual, OperatorID: g.Teacher, RecordedAt: at}
			drop.CreatedAt = at
			pickupAt := departureTime(t, j)
			grant := pickups[id].uniquePickup(pickupAt)
			if r.Portrait && grant != nil && pickupAt.After(now) {
				row.UpdatedAt, drop.UpdatedAt = at, at
				delayed[id] = newPendingPickup(run.ID, pickups[id], grant, pickupAt)
			}
			rows = append(rows, row)
			transfers = append(transfers, drop)
			if grant != nil && (pickupAt.Before(now) || r.Portrait && pickupAt.Equal(now)) {
				transfers = append(transfers, departureRecord(drop, grant, pickupAt))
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
			temp := float64(363+p.StudentID%5) / 10
			check := d.MorningHealthCheck{KindergartenID: k, ClassID: p.ClassID, StudentID: p.StudentID, PickupRecordID: p.ID, Date: t.Format(time.DateOnly), CheckStatus: d.HealthCheckCompleted, Temperature: &temp, OperatorID: &p.OperatorID}
			check.CreatedAt = p.RecordedAt
			if _, pending := delayed[p.StudentID]; pending {
				check.UpdatedAt = p.RecordedAt
			}
			checks = append(checks, check)
		}
		if err := tx.CreateInBatches(&checks, 150).Error; err != nil {
			return err
		}
		if len(delayed) > 0 {
			return rememberPortraitPickups(tx, run, t, delayed, rows, transfers, checks)
		}
	}
	g := r.Groups[0]
	if r.Portrait {
		return nil
	}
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

func menu(tx *gorm.DB, r Roster, k uint64, start time.Time, off map[string]bool) (uint64, error) {
	years, classes := repo.NewAcademicYearRepo(tx), repo.NewClassRepo(tx)
	plans := svc.NewDietPlanService(repo.NewDietPlanRepo(tx), repo.NewDietTemplateRepo(tx), repo.NewDietFoodRepo(tx), classes, years, repo.NewDietDriRepo(tx), svc.NewDietGroupObjectService(repo.NewDietGroupObjectRepo(tx), years, classes))
	_, week := start.ISOWeek()
	p, err := plans.CreatePlan(tx.Statement.Context, k, svc.DietPlanCreateInput{Name: sampleMenuName(r, week), AcademicYearID: r.Year, GroupObjectID: r.Diet, StartDate: start.Format(time.DateOnly), EndDate: start.AddDate(0, 0, 6).Format(time.DateOnly), WeekOfYear: week, CreatedMethod: d.DietPlanCreatedByCustom})
	if err != nil {
		return 0, err
	}
	if r.Portrait {
		return p.ID, savePortraitMenu(tx, plans, k, p.ID, start, off)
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
