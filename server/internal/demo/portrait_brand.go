package demo

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"kindergarten-server/internal/demo/portraitcast"
	"os"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	d "kindergarten-server/internal/domain"
	repo "kindergarten-server/internal/repository"
	svc "kindergarten-server/internal/service"
)

const (
	portraitSchool = "长沙市雨花区桃园幼儿园（虚构演示）"
	portraitColor  = "#E8A23A" // existing amber preset for the internal preview
	localLogoSHA   = "7e07f8038554f382a9eba06b1860e46fb135aa033d1a79d0658daa451504d227"
	portraitOrigin = portraitcast.Origin
	localLogoURL   = portraitOrigin + "/demo-art/portrait/brand.webp"
)

var (
	ErrBrand  = errors.New("园所、品牌或本机资源不匹配，请暂停演示并核对原始配置")
	ErrModule = errors.New("成长记录或膳食模块不可写，请核对本园授权后再准备")
)

func previewMark() ([]byte, error) {
	path := os.Getenv("DEMO_PORTRAIT_LOGO")
	if path == "" {
		return nil, nil
	}
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Size() != 35968 {
		return nil, ErrBrand
	}
	data, err := os.ReadFile(path)
	if err != nil || fmt.Sprintf("%x", sha256.Sum256(data)) != localLogoSHA {
		return nil, ErrBrand
	}
	return data, nil
}

// An unbranded preview is valid. It cannot acquire a logo by changing only
// the runtime path, and a branded preview cannot silently lose its source.
func matchesPortraitBrand(kg d.Kindergarten, r Roster) bool {
	if !r.Portrait || kg.Name != portraitSchool || kg.Status != "active" || (r.Base != portraitcast.LegacyOrigin && r.Base != portraitOrigin) {
		return false
	}
	if expected := os.Getenv("DEMO_API_ORIGIN"); expected != "" && expected != r.Base {
		return false
	}
	mark, err := previewMark()
	if err != nil {
		return false
	}
	if len(mark) == 0 {
		return kg.LogoURL == "" && kg.BrandColor == ""
	}
	return kg.AppChannel == d.AppChannelDedicated && r.Base == portraitOrigin && kg.LogoURL == localLogoURL && kg.BrandColor == portraitColor
}

func portraitScope(tx *gorm.DB, k uint64, r Roster) bool {
	var kg d.Kindergarten
	return singlePortraitSchool(tx, k) && tx.First(&kg, k).Error == nil && matchesPortraitBrand(kg, r)
}

// The brand is a local fixture, never an application registration. Only an
// empty presentation profile can be initialized. Preserve later manual edits.
func InstallPortraitMark(db *gorm.DB) error {
	mark, err := previewMark()
	if err != nil || len(mark) == 0 || db == nil || os.Getenv("DEMO_API_ORIGIN") != portraitOrigin {
		return ErrBrand
	}
	return db.Transaction(func(tx *gorm.DB) error {
		w, e := guard(tx)
		var r Roster
		if e != nil || w.School == 0 || w.Template != "portrait" || json.Unmarshal([]byte(w.Roster), &r) != nil || !r.Portrait || r.Base != portraitOrigin || r.Operator == 0 {
			return ErrGuard
		}
		if w.UntilAt != nil && w.UntilAt.After(time.Now()) {
			return ErrBusy
		}
		var kg d.Kindergarten
		if e = tx.Clauses(clause.Locking{Strength: "UPDATE"}).First(&kg, w.School).Error; e != nil {
			return e
		}
		if matchesPortraitBrand(kg, r) {
			return nil
		}
		if kg.Name != portraitSchool || kg.AppChannel != d.AppChannelDedicated || kg.Status != "active" || kg.LogoURL != "" || kg.BrandColor != "" {
			return ErrBrand
		}
		identity, e := inspectPortraitIdentity(tx, r, w.School)
		if e != nil || !identity.RosterReady || identity.PairRegistered {
			return ErrGuard
		}
		var principal d.UserRole
		if e = tx.Where("kindergarten_id=? AND role='admin'", w.School).First(&principal).Error; e != nil {
			return e
		}
		settings := svc.NewSettingsService(tx, repo.NewKindergartenRepo(tx), nil, nil, nil, nil, nil, repo.NewOperationLogRepo(tx))
		logo, color := localLogoURL, portraitColor
		if _, e = settings.UpdateKindergartenInfo(tx.Statement.Context, w.School, principal.UserID, svc.UpdateKindergartenInfoReq{LogoURL: &logo, BrandColor: &color}, "127.0.0.1", "demo-fixture"); e != nil {
			return e
		}
		if !portraitScope(tx, w.School, r) {
			return ErrBrand
		}
		run := RunLog{School: w.School, Actor: fmt.Sprint(r.Operator), Action: "brand", CreatedAt: time.Now()}
		if e = tx.Table("demo_runs").Create(&run).Error; e != nil {
			return e
		}
		return tx.Table("demo_workspace").Where("id=1").Update("revision", w.Revision+1).Error
	})
}

func ActivePortraitAssets(db *gorm.DB) ([]byte, bool) {
	var w Workspace
	var r Roster
	if db.Table("demo_workspace").Where("id=1 AND template='portrait' AND marker='isolated-sunflower-v1'").Take(&w).Error != nil || w.School == 0 ||
		json.Unmarshal([]byte(w.Roster), &r) != nil || !portraitScope(db, w.School, r) {
		return nil, false
	}
	b, err := previewMark()
	return b, err == nil
}

func portraitAccess(tx *gorm.DB, k uint64, now time.Time) error {
	modules := svc.NewEntitlementServiceWithClock(repo.NewEntitlementRepo(tx), repo.NewOrderRepo(tx), repo.NewKindergartenRepo(tx), nil, true, func() time.Time { return now })
	for _, key := range []string{"growth", "diet"} {
		decision, err := modules.Decide(tx.Statement.Context, k, key, true)
		if err != nil {
			return err
		}
		if !decision.Allowed {
			return ErrModule
		}
	}
	return nil
}
