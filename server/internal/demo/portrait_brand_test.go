package demo

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	d "kindergarten-server/internal/domain"
)

func TestPortraitBrandScope(t *testing.T) {
	t.Setenv("DEMO_API_ORIGIN", portraitOrigin)
	t.Setenv("DEMO_PORTRAIT_LOGO", "")
	kg := d.Kindergarten{Name: portraitSchool, Status: "active", AppChannel: d.AppChannelDedicated}
	r := Roster{Portrait: true, Base: portraitOrigin}
	require.True(t, matchesPortraitBrand(kg, r))
	for _, v := range []string{"https://example.invalid", "http://127.0.0.1:18322"} {
		wrong := r
		wrong.Base = v
		require.False(t, matchesPortraitBrand(kg, wrong))
	}
	kg.Name = "其他幼儿园"
	require.False(t, matchesPortraitBrand(kg, r))
	kg.Name = portraitSchool
	kg.BrandColor = "#3B82F6"
	require.False(t, matchesPortraitBrand(kg, r))
	kg.BrandColor = portraitColor
	kg.LogoURL = localLogoURL
	require.False(t, matchesPortraitBrand(kg, r))
	path := filepath.Join(t.TempDir(), "brand.webp")
	require.NoError(t, os.WriteFile(path, make([]byte, 35968), 0600))
	t.Setenv("DEMO_PORTRAIT_LOGO", path)
	require.False(t, matchesPortraitBrand(kg, r))
}

func TestPortraitRuntimeBoundaries(t *testing.T) {
	dsn := os.Getenv("DEMO_TEST_DSN")
	if dsn == "" {
		t.Skip("local isolated database required")
	}
	db, e := gorm.Open(mysql.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	require.NoError(t, e)
	pool, e := db.DB()
	require.NoError(t, e)
	defer func() {
		if err := pool.Close(); err != nil {
			t.Errorf("close isolated database: %v", err)
		}
	}()
	tx := db.Begin()
	require.NoError(t, tx.Error)
	defer tx.Rollback()
	w, e := guard(tx)
	require.NoError(t, e)
	if w.Template != "portrait" || w.School == 0 {
		t.Skip("portrait installation required")
	}
	var r Roster
	require.NoError(t, json.Unmarshal([]byte(w.Roster), &r))
	actor := fmt.Sprint(r.Operator)
	require.NoError(t, ValidateInstalledWorkspace(tx, r.Base, w.Template))
	require.ErrorIs(t, ValidateInstalledWorkspace(tx, r.Base, "link"), ErrGuard)
	require.ErrorIs(t, ValidateInstalledWorkspace(tx, "http://127.0.0.1:18321", w.Template), ErrGuard)
	before, ok := ActivePortraitAssets(tx)
	require.True(t, ok)
	if os.Getenv("DEMO_PORTRAIT_LOGO") != "" {
		require.Len(t, before, 35968)
	}
	require.NoError(t, GuardInstall(tx, r.Base, w.Template))
	enrolled, stateErr := InstallState(tx, r.Base, w.Template)
	require.NoError(t, stateErr)
	require.True(t, enrolled)
	require.ErrorIs(t, GuardInstall(tx, r.Base, "link"), ErrGuard)
	require.ErrorIs(t, GuardInstall(tx, "http://127.0.0.1:18321", w.Template), ErrGuard)
	require.NoError(t, tx.SavePoint("two_schools").Error)
	foreign := d.Kindergarten{Name: "第二个合成测试园", PublicCode: "isolatedother"}
	require.NoError(t, tx.Create(&foreign).Error)
	for i := 0; i < 2; i++ {
		if i == 1 {
			require.NoError(t, tx.Delete(&foreign).Error)
		}
		_, allowed := ActivePortraitAssets(tx)
		require.False(t, allowed)
		require.ErrorIs(t, ValidateInstalledWorkspace(tx, r.Base, w.Template), ErrGuard)
		require.ErrorIs(t, GuardInstall(tx, r.Base, w.Template), ErrGuard)
		_, e = PortraitInventory(tx)
		require.ErrorIs(t, e, ErrBrand)
	}
	require.NoError(t, tx.RollbackTo("two_schools").Error)
	for col, val := range map[string]string{"name": "乙园", "logo_url": "https://example.invalid/logo", "brand_color": "#173220"} {
		require.NoError(t, tx.SavePoint("original_brand").Error)
		require.NoError(t, tx.Model(&d.Kindergarten{}).Where("id=?", w.School).UpdateColumn(col, val).Error)
		_, ok = ActivePortraitAssets(tx)
		require.False(t, ok)
		_, e = Run(tx, "prepare", actor, w.Revision)
		require.ErrorIs(t, e, ErrBrand)
		_, e = PortraitInventory(tx)
		require.ErrorIs(t, e, ErrBrand)
		require.ErrorIs(t, ValidateInstalledWorkspace(tx, r.Base, w.Template), ErrBrand)
		require.NoError(t, tx.Table("demo_workspace").Where("id=1").Update("until_at", time.Now().Add(time.Hour)).Error)
		require.ErrorIs(t, GuardInstall(tx, r.Base, w.Template), ErrBusy)
		report, err := Run(tx, "check", actor, w.Revision)
		require.NoError(t, err)
		require.NotNil(t, report.Until)
		require.Empty(t, report.LocalLogo)
		require.Empty(t, report.Gallery)
		require.Equal(t, "品牌待核对", report.School)
		_, err = Run(tx, "end", "other", w.Revision)
		require.ErrorIs(t, err, ErrGuard)
		_, err = Run(tx, "end", actor, w.Revision-1)
		require.ErrorIs(t, err, ErrConflict)
		report, err = Run(tx, "end", actor, w.Revision)
		require.NoError(t, err)
		require.Nil(t, report.Until)
		require.Equal(t, w.Revision+1, report.Revision)
		var audit RunLog
		require.NoError(t, tx.Table("demo_runs").Order("id desc").Take(&audit).Error)
		require.Equal(t, "end", audit.Action)
		require.Equal(t, actor, audit.Actor)
		require.NoError(t, tx.RollbackTo("original_brand").Error)
	}
	for _, m := range []string{"growth", "diet"} {
		require.NoError(t, tx.SavePoint("authorized").Error)
		require.NoError(t, tx.Model(&d.Entitlement{}).Where("kindergarten_id=? AND module_code=?", w.School, m).UpdateColumns(map[string]any{"starts_at": time.Now().AddDate(-2, 0, 0), "expires_at": time.Now().AddDate(-1, 0, 0)}).Error)
		for _, a := range []string{"start", "refresh", "prepare", "reply"} {
			_, e = Run(tx, a, actor, w.Revision)
			require.ErrorIs(t, e, ErrModule)
		}
		current, e := Run(tx, "check", actor, w.Revision)
		require.NoError(t, e)
		require.Contains(t, current.Checks, ErrModule.Error())
		require.Nil(t, current.Rehearsal)
		require.NoError(t, tx.RollbackTo("authorized").Error)
	}
	stable, e := guard(tx)
	require.NoError(t, e)
	require.Equal(t, w.Revision, stable.Revision)
	require.Equal(t, w.Roster, stable.Roster)
}
