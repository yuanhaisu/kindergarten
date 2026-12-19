package demo

import (
	"encoding/json"
	"errors"
	"fmt"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	d "kindergarten-server/internal/domain"
	"time"
)

type Workspace struct {
	ID       int
	School   uint64
	Template string
	Roster   string
	UntilAt  *time.Time
	Revision int
}
type Group struct {
	Class, Teacher uint64
	Students       []uint64
}
type Roster struct {
	Groups                       []Group
	Parent, Diet, Year, Operator uint64
	Base                         string
}
type RunLog struct {
	ID            uint64
	School        uint64
	Actor, Action string
	CreatedAt     time.Time
}
type Item struct {
	School, RunID, RecordID uint64
	Slot                    string
}
type Report struct {
	School, Template, Date                           string
	Revision                                         int
	Until                                            *time.Time
	Checks                                           []string
	History                                          []RunLog
	Classes, Students, Teachers, Parents, Attendance int64
	Leave, Notice, Task                              bool
}

var ErrGuard = errors.New("演示环境未注册或连接目标错误")
var ErrConflict = errors.New("状态已变更，请重新检查")
var ErrBusy = errors.New("正在演示，请先结束演示")

func guard(tx *gorm.DB) (Workspace, error) {
	var w Workspace
	var match int
	if err := tx.Raw("SELECT DATABASE()='kindergarten_demo' AND SUBSTRING_INDEX(CURRENT_USER(),'@',1)='demo_runner'").Scan(&match).Error; err != nil || match != 1 {
		return w, ErrGuard
	}
	if err := tx.Table("demo_workspace").Clauses(clause.Locking{Strength: "UPDATE"}).Where("id=1 AND marker=?", "isolated-sunflower-v1").Take(&w).Error; err != nil {
		return w, ErrGuard
	}
	return w, nil
}
func Run(db *gorm.DB, action, actor string, revision int) (Report, error) {
	return runAt(db, action, actor, revision, time.Now())
}

var zone = time.FixedZone("CST", 8*3600)

func runAt(db *gorm.DB, action, actor string, revision int, now time.Time) (out Report, err error) {
	if db == nil {
		return out, ErrGuard
	}
	now = now.In(zone)
	day := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, zone)
	err = db.Transaction(func(tx *gorm.DB) error {
		w, e := guard(tx)
		if e != nil {
			return e
		}
		var r Roster
		if w.School == 0 || json.Unmarshal([]byte(w.Roster), &r) != nil || len(r.Groups) == 0 || len(r.Groups[0].Students) == 0 || r.Operator == 0 || actor != fmt.Sprint(r.Operator) {
			return ErrGuard
		}
		var kg d.Kindergarten
		if e = tx.First(&kg, w.School).Error; e != nil || kg.Status != "active" {
			return ErrGuard
		}
		if w.UntilAt != nil && !w.UntilAt.After(now) {
			w.UntilAt = nil
		}
		if action != "check" {
			if revision != w.Revision {
				return ErrConflict
			}
			if w.UntilAt != nil && action != "end" {
				return ErrBusy
			}
			log := RunLog{School: w.School, Actor: actor, Action: action, CreatedAt: now}
			if e = tx.Table("demo_runs").Create(&log).Error; e != nil {
				return e
			}
			switch action {
			case "start":
				until := now.Add(2 * time.Hour)
				w.UntilAt = &until
			case "end":
				w.UntilAt = nil
			case "prepare", "leave", "notice", "task":
				if e = prepare(tx, r, log, day); e != nil {
					return e
				}
			default:
				return ErrGuard
			}
			w.Revision++
			if e = tx.Table("demo_workspace").Where("id=1").Updates(map[string]any{"until_at": w.UntilAt, "revision": w.Revision}).Error; e != nil {
				return e
			}
		}
		out = Report{School: kg.Name, Template: w.Template, Date: day.Format(time.DateOnly), Until: w.UntilAt, Revision: w.Revision, Checks: []string{}}
		if e = inspect(tx, r, w.School, day, &out); e != nil {
			return e
		}
		if action == "start" && len(out.Checks) > 0 {
			return ErrConflict
		}
		return tx.Table("demo_runs").Where("school=?", w.School).Order("id desc").Limit(5).Find(&out.History).Error
	})
	return
}

func Guard(db *gorm.DB) error {
	if db == nil {
		return ErrGuard
	}
	return db.Transaction(func(tx *gorm.DB) error { _, err := guard(tx); return err })
}
