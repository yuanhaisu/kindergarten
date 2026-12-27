package demo

import (
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"gorm.io/gorm"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
)

// RehearsalStatus only reports the selected sample, never private content.
// Unconfirmed artwork can be omitted from a text-only rehearsal.
type RehearsalStatus struct {
	Coverage      *PortraitCoverage `json:",omitempty"`
	GrowthReady   bool
	VisibleImages int
	Submissions   int
	Pending       int
	ReplyReady    bool
	ReplyTitle    string
	CopyPending   int
	CopyPreserved int
}

func sampleMenuName(r Roster, week int) string {
	name := "阳光"
	if r.LeaveParent != 0 {
		name = "桃园"
	}
	return fmt.Sprintf("%s食谱 · 第%d周", name, week)
}

// Rename only the original generated title of this week's registered plan.
// User titles, dishes, other plans and previously processed weeks are left alone.
func upgradeSampleMenu(tx *gorm.DB, r Roster, k uint64, monday time.Time, slots map[string]uint64, save func(string, uint64) error) error {
	key := "meal/" + monday.Format(time.DateOnly)
	once := "rehab/v1/" + key
	id := slots[key]
	if id == 0 || slots[once] != 0 {
		return nil
	}
	_, week := monday.ISOWeek()
	oldName, newName := sampleMenuName(Roster{}, week), sampleMenuName(r, week)
	var n int64
	if err := tx.Model(&d.MealPlan{}).Where("kindergarten_id=? AND academic_year_id=? AND name=? AND id<>?", k, r.Year, newName, id).Count(&n).Error; err != nil {
		return err
	}
	if n == 0 {
		if err := tx.Model(&d.MealPlan{}).Where("id=? AND kindergarten_id=? AND academic_year_id=? AND group_object_id=? AND start_date=? AND name=?", id, k, r.Year, r.Diet, monday, oldName).Update("name", newName).Error; err != nil {
			return err
		}
	}
	return save(once, id)
}

func rehearsalSlots(tx *gorm.DB, k uint64) (map[string]uint64, error) {
	var items []Item
	if err := tx.Table("demo_items").Where("school=? AND slot LIKE ?", k, "rehab/v1/%").Find(&items).Error; err != nil {
		return nil, err
	}
	slots := map[string]uint64{}
	for _, it := range items {
		slots[it.Slot] = it.RecordID
	}
	return slots, nil
}

func inspectRehearsal(tx *gorm.DB, r Roster, k uint64, day time.Time, out *Report) error {
	slots, err := rehearsalSlots(tx, k)
	if err != nil {
		return err
	}
	summary := &RehearsalStatus{}
	out.Rehearsal = summary
	if len(slots) == 0 {
		out.Checks = append(out.Checks, "请准备桃园两班样本")
		return nil
	}
	if r.Portrait {
		if !out.skipCoverage {
			summary.Coverage, err = inspectPortraitCoverage(tx, r, k)
			if err != nil {
				return err
			}
			for _, f := range summary.Coverage.Core {
				summary.VisibleImages += f.Photos
			}
		}
		summary.GrowthReady, err = portraitReady(tx, r, k)
		if err != nil {
			return err
		}
		if !summary.GrowthReady {
			out.Checks = append(out.Checks, "请复核写实活动、配图及接收家庭")
		} else {
			summary.CopyPending, summary.CopyPreserved, err = portraitCopy(tx, r, k, false)
			if err != nil {
				return err
			}
		}
	} else {
		summary.GrowthReady, err = rehearsalGrowthReady(tx, r, k)
		if err != nil {
			return err
		}
		if !summary.GrowthReady {
			out.Checks = append(out.Checks, "请复核两班成长记录与接收家庭")
		} else {
			n, valid, e := visibleRehearsalImages(tx, r, k, slots)
			if e != nil {
				return e
			}
			summary.VisibleImages = n
			if !valid {
				out.Checks = append(out.Checks, "请复核中一班插图、出镜人和家庭绑定")
			}
		}
	}
	prefix := rehearsalPrefix(day, slots)
	for i, g := range r.Groups[:2] {
		var rows []d.TaskCheckIn
		err = tx.Model(&d.TaskCheckIn{}).Joins("JOIN parent_tasks t ON t.id=task_check_ins.task_id").
			Where("t.kindergarten_id=? AND t.class_id=? AND t.creator_id=? AND t.id=? AND t.status=1 AND t.deleted_at IS NULL AND t.start_date<=? AND t.end_date>=?", k, g.Class, g.Teacher, slots[fmt.Sprintf("%stask/%d", prefix, i)], day, day).
			Where("task_check_ins.id=? AND task_check_ins.student_id=? AND task_check_ins.withdrawn_at IS NULL", slots[fmt.Sprintf("%scheckin/%d", prefix, i)], g.Students[1]).Find(&rows).Error
		if err != nil {
			return err
		}
		for _, row := range rows {
			summary.Submissions++
			if row.ResponseID == 0 {
				summary.Pending++
			}
		}
	}
	if r.Portrait {
		reply, err := inspectPortraitReply(tx, r, k, day, slots)
		if errors.Is(err, ErrGuard) {
			out.Checks = append(out.Checks, "请检查中一班待回应场景登记，保留历史提交")
			return nil
		}
		if err != nil {
			return err
		}
		if reply.next == 0 {
			out.Checks = append(out.Checks, "请准备本月亲子任务")
		}
		summary.ReplyReady, summary.ReplyTitle = reply.ready, reply.title
	}
	return nil
}

// Use the parent read path. A file URL or an individual log alone grants no photo access.
func visibleRehearsalImages(tx *gorm.DB, r Roster, k uint64, slots map[string]uint64) (int, bool, error) {
	p := svc.NewParentPortalService(tx, repo.NewParentRepo(tx), repo.NewUserRoleRepo(tx), repo.NewStudentRepo(tx), repo.NewClassRepo(tx), nil, nil, nil)
	ctx := tx.Statement.Context
	g := r.Groups[0]
	visible := 0
	for i := 1; i <= 2; i++ {
		sid := g.Students[i]
		mid, logID := slots[fmt.Sprintf("rehab/v1/media/%d", i)], slots[fmt.Sprintf("rehab/v1/log/0/0/%d", i)]
		var count int64
		if err := tx.Model(&d.GrowthMedia{}).Where("id=? AND log_id=? AND kindergarten_id=? AND class_id=? AND file_url=? AND file_type='image'", mid, logID, k, g.Class, asset(r.Base, 402+i)).Count(&count).Error; err != nil {
			return 0, false, err
		}
		if count != 1 {
			return 0, false, nil
		}
		if err := tx.Model(&d.GrowthMediaStudent{}).Where("media_id=? AND student_id<>? AND status=? AND manual_confirmed=1", mid, sid, d.MediaStudentStatusConfirmed).Count(&count).Error; err != nil {
			return 0, false, err
		}
		if count > 0 {
			return 0, false, nil
		}
		var link d.StudentParent
		if err := tx.Where("student_id=? AND is_primary=1", sid).Take(&link).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return 0, false, nil
			}
			return 0, false, err
		}
		pc, err := p.ResolveContext(ctx, link.UserID, k, &sid)
		if err != nil || pc.CurrentStudent == nil || pc.CurrentStudent.ID != sid {
			return 0, false, nil
		}
		detail, err := p.GrowthFeedDetail(ctx, pc, logID)
		if err != nil {
			if errors.Is(err, svc.ErrParentForbidden) || errors.Is(err, svc.ErrParentNotFound) {
				return 0, false, nil
			}
			return 0, false, err
		}
		// The service keeps feedMediaItem private. Read the same JSON contract as the client.
		payload, err := json.Marshal(detail["media"])
		if err != nil {
			return 0, false, err
		}
		var media []struct{ ID uint64 }
		if err = json.Unmarshal(payload, &media); err != nil {
			return 0, false, err
		}
		for _, item := range media {
			if item.ID == mid {
				visible++
			}
		}
	}
	return visible, true, nil
}
