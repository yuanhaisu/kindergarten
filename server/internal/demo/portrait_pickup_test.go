package demo

import (
	"encoding/json"
	"os"
	"testing"
	"time"

	"gorm.io/driver/mysql"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"

	d "kindergarten-server/internal/domain"
)

func TestUniqueHistoricalPickup(t *testing.T) {
	at := time.Date(2026, 12, 24, 16, 10, 0, 0, zone)
	created, approved, later := at.AddDate(0, -2, 0), at.Add(-time.Minute), at.Add(time.Minute)
	primary := pickupPrimary{StudentID: 8, UserID: 11, Relation: d.RelationFather, Name: "虚构家长", Phone: "primary"}
	legacy := d.PickupAuthorization{StudentID: primary.StudentID, CreatorID: primary.UserID, UserID: &primary.UserID, Name: primary.Name, Phone: primary.Phone, Relation: "father", Status: 1, AllowPickup: true, ReviewStatus: 1, AuditedAt: &created}
	legacy.ID, legacy.CreatedAt = 21, created
	dedicated := legacy
	dedicated.ID, dedicated.UserID, dedicated.AuditedAt = 22, nil, &approved
	otherID := uint64(88)
	for _, mode := range []struct {
		name      string
		grant     d.PickupAuthorization
		dedicated bool
	}{
		{"shared", legacy, false}, {"dedicated", dedicated, true},
	} {
		t.Run(mode.name, func(t *testing.T) {
			grant := mode.grant
			choose := func(want uint64, grants ...d.PickupAuthorization) {
				t.Helper()
				f := pickupFamily{primary: primary, dedicated: mode.dedicated, grants: grants}
				got := f.uniquePickup(at)
				if want == 0 && got != nil || want != 0 && (got == nil || got.ID != want) {
					t.Fatal("unexpected pickup choice")
				}
			}
			choose(0)
			choose(grant.ID, grant)
			second := grant
			second.ID++
			choose(0, grant, second)
			choose(0, second, grant)
			onTime := grant
			onTime.AuditedAt, onTime.ExpireAt = &at, &at
			choose(grant.ID, onTime)
			for name, edit := range map[string]func(*d.PickupAuthorization){
				"another child": func(a *d.PickupAuthorization) { a.StudentID++ },
				"other creator": func(a *d.PickupAuthorization) { a.CreatorID++ },
				"other person":  func(a *d.PickupAuthorization) { a.UserID = &otherID },
				"delegate": func(a *d.PickupAuthorization) {
					a.Relation = "uncle"
					a.Name = "其他接送人"
					a.Phone = "delegate"
					a.UserID = nil
				},
				"wrong relation":             func(a *d.PickupAuthorization) { a.Relation = "mother" },
				"wrong name":                 func(a *d.PickupAuthorization) { a.Name = "另一个人" },
				"wrong phone":                func(a *d.PickupAuthorization) { a.Phone = "new-contact" },
				"no audit":                   func(a *d.PickupAuthorization) { a.AuditedAt = nil },
				"tomorrow's audit":           func(a *d.PickupAuthorization) { next := at.AddDate(0, 0, 1); a.AuditedAt = &next },
				"no creation":                func(a *d.PickupAuthorization) { a.CreatedAt = time.Time{} },
				"created late":               func(a *d.PickupAuthorization) { a.CreatedAt = later },
				"approval predates creation": func(a *d.PickupAuthorization) { a.CreatedAt = at; a.AuditedAt = &approved },
				"expired":                    func(a *d.PickupAuthorization) { a.ExpireAt = &approved },
				"revoked":                    func(a *d.PickupAuthorization) { a.Status = 0 },
				"not approved":               func(a *d.PickupAuthorization) { a.ReviewStatus = 0 },
				"no pickup":                  func(a *d.PickupAuthorization) { a.AllowPickup = false },
				"deleted":                    func(a *d.PickupAuthorization) { a.DeletedAt.Valid = true },
			} {
				t.Run(name, func(t *testing.T) {
					invalid := second
					edit(&invalid)
					choose(0, invalid)
					choose(grant.ID, grant, invalid)
					choose(grant.ID, invalid, grant)
				})
			}
		})
	}
	legacyFamily := pickupFamily{primary: primary, grants: []d.PickupAuthorization{dedicated}}
	if legacyFamily.uniquePickup(at) != nil || (*pickupFamily)(nil).uniquePickup(at) != nil {
		t.Fatal("missing identity silently accepted")
	}
}

func TestPortraitPickupHistory(t *testing.T) {
	dsn := os.Getenv("DEMO_TEST_DSN")
	if dsn == "" {
		t.Skip("isolated portrait database required")
	}
	db, err := gorm.Open(mysql.Open(dsn), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})
	if err != nil {
		t.Fatal("connect isolated database")
	}
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	pool, err := db.DB()
	check(err)
	defer func() {
		if err := pool.Close(); err != nil {
			t.Errorf("close isolated database: %v", err)
		}
	}()
	tx := db.Begin()
	check(tx.Error)
	defer func() { check(tx.Rollback().Error) }()
	w, err := guard(tx)
	check(err)
	if w.Template != "portrait" {
		t.Skip("portrait only")
	}
	var r Roster
	check(json.Unmarshal([]byte(w.Roster), &r))
	today := time.Now().In(zone)
	yesterday := today.AddDate(0, 0, -1)
	at := time.Date(yesterday.Year(), yesterday.Month(), yesterday.Day(), 16, 10, 0, 0, zone)
	sid := r.Groups[0].Students[0]
	read := func() *d.PickupAuthorization {
		t.Helper()
		families, e := loadPickupFamilies(tx, w.School)
		check(e)
		return families[sid].uniquePickup(at)
	}
	rosterReady := func(want bool) {
		t.Helper()
		report, e := inspectPortraitIdentity(tx, r, w.School)
		check(e)
		if report.RosterReady != want {
			t.Fatalf("wrong roster readiness, expected %v", want)
		}
	}
	rosterReady(true)
	mine := read()
	if mine == nil || mine.CreatorID != r.Parent {
		t.Fatal("missing valid historical primary")
	}
	oldName, oldPhone := mine.Name, mine.Phone
	check(tx.Model(mine).UpdateColumn("name", "另一位虚构接送人").Error)
	rosterReady(false)
	check(tx.Model(mine).Updates(map[string]any{"name": oldName, "phone": "13900009999"}).Error)
	rosterReady(false)
	check(tx.Model(mine).UpdateColumn("phone", oldPhone).Error)
	rosterReady(true)
	// A later review cannot retroactively authorize the prior day's pickup.
	other := *mine
	// GORM updates through pointer fields. Keep today independent from the test row.
	lateReview := today
	other.ID, other.AuditedAt = 0, &lateReview
	check(tx.Create(&other).Error)
	if got := read(); got == nil || got.ID != mine.ID {
		t.Fatal("late approval replaced historical primary")
	}
	check(tx.Model(&other).UpdateColumn("audited_at", at).Error)
	if read() != nil {
		t.Fatal("duplicate approvals were resolved by row order")
	}
	rosterReady(false)
	check(tx.Model(&other).UpdateColumn("name", "另一位虚构接送人").Error)
	if got := read(); got == nil || got.ID != mine.ID {
		t.Fatal("delegate replaced historical primary")
	}
	rosterReady(true)
	if !today.After(at) {
		t.Fatal("test clock must remain later than the pickup")
	}
	check(tx.Model(mine).UpdateColumn("audited_at", today).Error)
	if read() != nil {
		t.Fatal("unapproved primary was replaced with a delegate")
	}
}
