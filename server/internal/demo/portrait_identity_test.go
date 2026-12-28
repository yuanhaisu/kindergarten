package demo

import (
	"crypto/rand"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"strings"
	"testing"

	driver "github.com/go-sql-driver/mysql"
	"github.com/stretchr/testify/require"
	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
	d "kindergarten-server/internal/domain"
	svc "kindergarten-server/internal/service"
)

func TestPortraitFamilyComposition(t *testing.T) {
	seen := map[string]bool{}
	for n := 0; n < 120; n++ {
		family := portraitFamily("样本", n, "http://127.0.0.1:18322")
		require.True(t, family[0].Primary)
		if n < 4 {
			require.Len(t, family, 1)
			require.Equal(t, []string{"mother", "father", "father", "mother"}[n], family[0].Relation)
		}
		for i, p := range family {
			require.False(t, seen[p.Phone])
			seen[p.Phone] = true
			require.Equal(t, i == 0, p.Primary)
			require.NotEmpty(t, p.Avatar)
		}
	}
	require.Len(t, seen, 178)
}

// Use an explicitly selected local demo database. Initial enrollment, pair
// registration and fault injection run only on a blank workspace and roll back.
// An existing installation is inspected read-only, including old shared samples.
func TestPortraitIdentity(t *testing.T) {
	dsn := os.Getenv("DEMO_TEST_DSN")
	if dsn == "" {
		t.Skip("isolated demo database required")
	}
	cfg, err := driver.ParseDSN(dsn)
	if err != nil || cfg.User != "demo_runner" || cfg.DBName != "kindergarten_demo" || cfg.Net != "tcp" {
		t.Fatal("local demo database required")
	}
	if host, _, err := net.SplitHostPort(cfg.Addr); err != nil || host != "127.0.0.1" {
		t.Fatal("local demo database required")
	}
	db, err := gorm.Open(mysql.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	require.NoError(t, err)
	pool, err := db.DB()
	require.NoError(t, err)
	defer func() {
		if err := pool.Close(); err != nil {
			t.Errorf("close isolated database: %v", err)
		}
	}()
	tx := db.Begin()
	require.NoError(t, tx.Error)
	defer func() { require.NoError(t, tx.Rollback().Error) }()
	w, err := guard(tx)
	require.NoError(t, err)
	fresh := w.School == 0
	if fresh {
		const base = "http://127.0.0.1:18342"
		registered, err := InstallState(tx, base, "portrait")
		require.NoError(t, err)
		require.False(t, registered)
		op, principal := rand.Text()+"2aZ", rand.Text()+"2aZ"
		require.ErrorIs(t, Initialize(tx, "portrait", "http://127.0.0.1:18343", op, principal), ErrGuard)
		require.NoError(t, Initialize(tx, "portrait", base, op, principal))
		require.ErrorIs(t, Initialize(tx, "portrait", "http://127.0.0.1:18322", op, principal), ErrGuard)
		require.NoError(t, Initialize(tx, "portrait", base, op, principal))
		require.ErrorIs(t, Initialize(tx, "taoyuan", base, op, principal), ErrGuard)
		w, err = guard(tx)
		require.NoError(t, err)
	} else if w.Template != "portrait" {
		t.Skip("portrait only")
	}
	var r Roster
	require.NoError(t, json.Unmarshal([]byte(w.Roster), &r))
	check := func() *PortraitIdentity {
		info, err := inspectPortraitIdentity(tx, r, w.School)
		require.NoError(t, err)
		return info
	}
	info := check()
	require.True(t, info.RosterReady, info.Findings)
	require.Equal(t, 18, info.Teachers)
	require.Equal(t, 120, info.Students)
	require.Equal(t, 178, info.Parents)
	if !fresh {
		return
	}
	require.Equal(t, d.AppChannelDedicated, info.Channel)
	require.Zero(t, info.PendingContacts)
	require.False(t, info.PairRegistered)
	require.False(t, info.BusinessOpen)
	require.NotNil(t, r.PortraitMembers)
	var logs int64
	require.NoError(t, tx.Model(&d.OperationLog{}).Where("kindergarten_id=? AND action='register_contact'", w.School).Count(&logs).Error)
	require.Equal(t, int64(196), logs)
	require.NoError(t, tx.Model(&d.OperationLog{}).Where("kindergarten_id=? AND action='audit_authorized_person'", w.School).Count(&logs).Error)
	require.Equal(t, int64(120), logs)

	pair := svc.PairRegistration{
		Teacher: svc.AppRegistration{Name: "合成教学端", AppID: fmt.Sprintf("wx%016x", w.School*2)},
		Parent:  svc.AppRegistration{Name: "合成家庭端", AppID: fmt.Sprintf("wx%016x", w.School*2+1)},
		Reason:  "隔离样板核对双端登记",
	}
	_, err = svc.NewPairService(tx).Register(tx.Statement.Context, w.School, pair, "demo_ops")
	require.NoError(t, err)
	info = check()
	require.True(t, info.PairRegistered)
	require.False(t, info.BusinessOpen)
	require.Equal(t, uint64(1), info.PairRevision)
	body, err := json.Marshal(info)
	require.NoError(t, err)
	for _, s := range []string{pair.Teacher.AppID, pair.Parent.AppID, "1390000", "invite", "phone", "user_id"} {
		require.NotContains(t, strings.ToLower(string(body)), s)
	}

	m := r.PortraitMembers
	r.PortraitMembers = nil
	require.False(t, check().RosterReady)
	r.PortraitMembers = m
	m.Parents[4], m.Parents[6] = m.Parents[6], m.Parents[4]
	require.False(t, check().RosterReady, "a same-size family swap must fail")
	m.Parents[4], m.Parents[6] = m.Parents[6], m.Parents[4]
	require.True(t, check().RosterReady)

	negative := func(query string, args ...any) *PortraitIdentity {
		require.NoError(t, tx.SavePoint("before_fault").Error)
		result := tx.Exec(query, args...)
		require.NoError(t, result.Error)
		require.Equal(t, int64(1), result.RowsAffected)
		bad := check()
		require.False(t, bad.RosterReady)
		require.NoError(t, tx.RollbackTo("before_fault").Error)
		return bad
	}
	contact := negative("UPDATE dedicated_contacts SET confirmed=0 WHERE kindergarten_id=? AND role='teacher' AND user_id=?", w.School, m.Teachers[8])
	require.Equal(t, 1, contact.PendingContacts)
	negative("UPDATE parent_profiles SET status=2 WHERE kindergarten_id=? AND user_id=?", w.School, m.Parents[7][1])
	negative("UPDATE pickup_authorizations SET status=0 WHERE student_id=?", r.Groups[3].Students[6])
	negative("UPDATE class_teachers SET status=0 WHERE class_id=? AND user_id=?", r.Groups[5].Class, m.Teachers[17])
	negative("UPDATE student_parents SET is_primary=1 WHERE student_id=? AND is_primary=0", r.Groups[0].Students[5])
	require.True(t, check().RosterReady)
	require.NoError(t, tx.Create(&d.Kindergarten{Name: "隔离负例园", AppChannel: d.AppChannelDedicated, Status: d.KindergartenStatusActive}).Error)
	_, err = inspectPortraitIdentity(tx, r, w.School)
	require.ErrorIs(t, err, ErrGuard)
}
