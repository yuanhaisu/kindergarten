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
	Portrait                     bool `json:",omitempty"`
	Authors                      [3]uint64
	LeaveParent                  uint64 `json:",omitempty"`
	Groups                       []Group
	Parent, Diet, Year, Operator uint64
	Base                         string
	PortraitMembers              *PortraitMembers `json:",omitempty"`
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
	MonthlyClasses                                   *int           `json:",omitempty"`
	BrandMismatch                                    bool           `json:",omitempty"`
	LeavePreview                                     *PortraitLeave `json:",omitempty"`
	skipCoverage                                     bool
	Gallery                                          []PortraitSlide      `json:",omitempty"`
	LocalLogo                                        string               `json:",omitempty"`
	Identity                                         *PortraitIdentity    `json:",omitempty"`
	Assets                                           *PortraitAssetHealth `json:",omitempty"`
	Rehearsal                                        *RehearsalStatus     `json:",omitempty"`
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
		if r.Portrait != (w.Template == "portrait") || (w.Template == "taoyuan" || r.Portrait) != (r.LeaveParent != 0) || (r.LeaveParent != 0 && (len(r.Groups) < 2 || len(r.Groups[0].Students) < 3 || len(r.Groups[1].Students) < 3 || r.Groups[0].Class == r.Groups[1].Class)) {
			return ErrGuard
		}
		var kg d.Kindergarten
		if e = tx.First(&kg, w.School).Error; e != nil || kg.Status != "active" {
			return ErrGuard
		}
		if w.UntilAt != nil && !w.UntilAt.After(now) {
			w.UntilAt = nil
		}
		out = Report{School: kg.Name, Template: w.Template, Date: day.Format(time.DateOnly), Until: w.UntilAt, Revision: w.Revision, Checks: []string{}}
		if r.Portrait {
			out.skipCoverage = action != "check" && action != "prepare"
			if !singlePortraitSchool(tx, w.School) {
				return ErrGuard
			}
			if !matchesPortraitBrand(kg, r) {
				// A branded preview must not leak even its name on mismatch.
				// Only expose the existing lock to its own operator.
				if w.UntilAt == nil || (action != "check" && action != "end") {
					return ErrBrand
				}
				out.School = "品牌待核对"
				out.BrandMismatch = true
				out.Checks = []string{ErrBrand.Error()}
				if action == "end" {
					if revision != w.Revision {
						return ErrConflict
					}
					log := RunLog{School: w.School, Actor: actor, Action: action, CreatedAt: now}
					if e = tx.Table("demo_runs").Create(&log).Error; e != nil {
						return e
					}
					out.Until = nil
					out.Revision++
					return tx.Table("demo_workspace").Where("id=1").Updates(map[string]any{"until_at": nil, "revision": out.Revision}).Error
				}
				return nil
			}
			out.LocalLogo = kg.LogoURL
			accessErr := portraitAccess(tx, w.School, now)
			if accessErr != nil {
				if !errors.Is(accessErr, ErrModule) || (action != "check" && action != "end") {
					return accessErr
				}
				out.Checks = append(out.Checks, ErrModule.Error())
			}
			out.Identity, e = inspectPortraitIdentity(tx, r, w.School)
			if e != nil {
				return e
			}
			if !out.Identity.RosterReady {
				if action != "check" && action != "end" {
					return ErrConflict
				}
				out.Checks = append(out.Checks, "请维护人员核对人员预录、班级和家庭授权")
			}
			out.Assets, e = CheckPortraitAssets(w.Template)
			if e != nil {
				if action != "check" && action != "end" {
					return e
				}
				out.Checks = append(out.Checks, "写实素材包校验失败，请核对原件后重启")
			}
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
			case "prepare", "leave", "notice", "task", "reply", "refresh":
				if (action == "refresh" || action == "reply") && !r.Portrait {
					return ErrGuard
				}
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
		out.Revision, out.Until = w.Revision, w.UntilAt
		if r.Portrait && (!out.Identity.RosterReady || len(out.Checks) > 0) {
			// Do not read household feeds with an inconsistent member map.
			out.Classes, out.Students, out.Teachers, out.Parents = int64(len(r.Groups)), int64(out.Identity.Students), int64(out.Identity.Teachers), int64(out.Identity.Parents)
		} else if e = inspect(tx, r, w.School, day, &out, now); e != nil {
			return e
		}
		if r.Portrait && out.Assets != nil && out.Identity.RosterReady && out.Rehearsal != nil && out.Rehearsal.GrowthReady {
			out.Gallery = storySlides(r.Base)
		}
		if action == "start" && len(out.Checks) > 0 {
			return ErrConflict
		}
		return tx.Table("demo_runs").Where("school=?", w.School).Order("id desc").Limit(5).Find(&out.History).Error
	})
	return
}

// GuardInstall runs before migrations and seeding, including on a stopped
// instance. The command launcher also excludes other local lifecycle commands.
func GuardInstall(db *gorm.DB, origin, template string) error {
	_, err := InstallState(db, origin, template)
	return err
}

// InstallState lets the launcher distinguish a new pair of passwords from
// recovery of an existing workspace. A missing local file must never reset it.
func InstallState(db *gorm.DB, origin, template string) (bool, error) {
	if db == nil {
		return false, ErrGuard
	}
	var enrolled bool
	err := db.Transaction(func(tx *gorm.DB) error {
		w, err := guard(tx)
		if err != nil {
			return err
		}
		if w.UntilAt != nil && w.UntilAt.After(time.Now()) {
			return ErrBusy
		}
		if w.School != 0 {
			var r Roster
			if w.Template != template || json.Unmarshal([]byte(w.Roster), &r) != nil || origin != r.Base || (template == "portrait" && !singlePortraitSchool(tx, w.School)) {
				return ErrGuard
			}
		}
		enrolled = w.School != 0
		return nil
	})
	return enrolled && err == nil, err
}

// ValidateInstalledWorkspace runs before serving the local asset routes.
// The migration guard alone cannot require media: fresh databases are empty.
func ValidateInstalledWorkspace(db *gorm.DB, origin, template string) error {
	if db == nil {
		return ErrGuard
	}
	return db.Transaction(func(tx *gorm.DB) error {
		w, err := guard(tx)
		if err != nil || w.School == 0 {
			return ErrGuard
		}
		var r Roster
		if json.Unmarshal([]byte(w.Roster), &r) != nil || r.Portrait != (w.Template == "portrait") {
			return ErrGuard
		}
		if w.Template != template || r.Base != origin {
			return ErrGuard
		}
		if r.Portrait {
			if !singlePortraitSchool(tx, w.School) {
				return ErrGuard
			}
			var school d.Kindergarten
			if err = tx.First(&school, w.School).Error; err != nil || !matchesPortraitBrand(school, r) {
				return ErrBrand
			}
		}
		health, err := CheckPortraitAssets(w.Template)
		if err != nil {
			return err
		}
		if health != nil && !PortraitHasExtra() {
			var count int64
			if err = tx.Table("demo_items").Where("school=? AND slot=?", w.School, portraitRoot+"D13").Count(&count).Error; err != nil || count > 0 {
				return ErrGuard
			}
		}
		return nil
	})
}
