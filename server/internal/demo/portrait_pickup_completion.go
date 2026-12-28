package demo

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	d "kindergarten-server/internal/domain"
)

func departureTime(day time.Time, index int) time.Time {
	return day.Add(16*time.Hour + time.Duration(10+index)*time.Minute)
}

func departureRecord(drop d.PickupRecord, grant *d.PickupAuthorization, at time.Time) d.PickupRecord {
	row := d.PickupRecord{
		KindergartenID: drop.KindergartenID, ClassID: drop.ClassID, StudentID: drop.StudentID, Date: drop.Date,
		OperatorID: drop.OperatorID, Type: d.PickupTypePickUp, Method: d.PickupMethodManual, RecordedAt: at,
		PickupName: grant.Name, PickupRelation: grant.Relation, PickupPersonID: &grant.ID,
	}
	row.CreatedAt = at
	return row
}

// A day marker alone does not establish ownership. Only this preparation's
// untouched attendance, drop-off, health check and exact guardian can qualify.
// Keep a digest in the existing ledger rather than duplicating contact details.
type pendingPickup struct {
	Run, Guardian, Grant  uint64
	Dedicated             bool
	Due                   time.Time
	Name, Phone, Relation string
	Granted               time.Time
	Approved              *time.Time
}

func newPendingPickup(run uint64, f *pickupFamily, grant *d.PickupAuthorization, due time.Time) pendingPickup {
	return pendingPickup{run, f.primary.UserID, grant.ID, f.dedicated, due, grant.Name, grant.Phone, grant.Relation, grant.CreatedAt, grant.AuditedAt}
}

func (p pendingPickup) proof(a d.Attendance, drop d.PickupRecord, check d.MorningHealthCheck) (string, error) {
	if p.Run == 0 || p.Guardian == 0 || p.Grant == 0 || a.ID == 0 || drop.ID == 0 || check.ID == 0 ||
		drop.Type != d.PickupTypeDropOff || a.StudentID != drop.StudentID || check.StudentID != drop.StudentID ||
		check.PickupRecordID != drop.ID || a.DeletedAt.Valid || drop.DeletedAt.Valid || check.DeletedAt.Valid {
		return "", ErrGuard
	}
	// The MySQL driver may scan DATE into a string with a time suffix.
	// Both queries are constrained to the same school day.
	check.Date = ""
	b, err := json.Marshal([]any{p, a, drop, check})
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("departure/%s/%x", p.Due.Format(time.DateOnly), sha256.Sum256(b)), nil
}

func rememberPortraitPickups(tx *gorm.DB, run RunLog, day time.Time, delayed map[uint64]pendingPickup, rows []d.Attendance, transfers []d.PickupRecord, checks []d.MorningHealthCheck) error {
	items := []Item{{School: run.School, RunID: run.ID, RecordID: run.ID, Slot: "departure/open/" + day.Format(time.DateOnly)}}
	// Both rows and checks were built in drop-off order. The transfer
	// batch may additionally contain children who already went home.
	i := 0
	for _, drop := range transfers {
		if drop.Type != d.PickupTypeDropOff {
			continue
		}
		if i >= len(rows) || i >= len(checks) {
			return ErrGuard
		}
		if p, ok := delayed[drop.StudentID]; ok {
			key, err := p.proof(rows[i], drop, checks[i])
			if err != nil {
				return err
			}
			items = append(items, Item{School: run.School, RunID: run.ID, Slot: key, RecordID: drop.ID})
		}
		i++
	}
	if len(items) != len(delayed)+1 {
		return ErrGuard
	}
	return tx.Table("demo_items").CreateInBatches(&items, 150).Error
}

// Treat manual pickup planning, QR use and deleted records as intentional.
// Include withdrawn/expired attempts so a later rerun cannot reinterpret them.
func skipManualHandoffs(tx *gorm.DB, k uint64, day time.Time, skip map[uint64]bool) error {
	next := day.AddDate(0, 0, 1)
	for _, q := range []*gorm.DB{
		tx.Unscoped().Model(&d.PickupDailyDesignation{}).Where("kindergarten_id=? AND date=?", k, day),
		tx.Unscoped().Model(&d.PickupVerification{}).Where("kindergarten_id=? AND verified_at>=? AND verified_at<?", k, day, next),
		tx.Unscoped().Model(&d.PickupQRCode{}).Where("student_id IN (?) AND created_at>=? AND created_at<?", tx.Model(&d.Student{}).Select("id").Where("kindergarten_id=?", k), day, next),
		tx.Unscoped().Model(&d.PickupRecord{}).Where("kindergarten_id=? AND date=? AND deleted_at IS NOT NULL", k, day),
		tx.Unscoped().Model(&d.MorningHealthCheck{}).Where("kindergarten_id=? AND date=? AND deleted_at IS NOT NULL", k, day),
	} {
		var ids []uint64
		if err := q.Pluck("student_id", &ids).Error; err != nil {
			return err
		}
		for _, id := range ids {
			skip[id] = true
		}
	}
	return nil
}

func finishPortraitPickups(tx *gorm.DB, r Roster, run RunLog, day time.Time, slots map[string]uint64, save func(string, uint64) error) error {
	date := day.Format(time.DateOnly)
	original := slots["departure/open/"+date]
	closed := "departure/closed/" + date
	if !r.Portrait || original == 0 || original != slots["day/"+date] || slots[closed] != 0 || run.CreatedAt.Before(departureTime(day, 0)) {
		return nil
	}
	k := run.School
	// Match the pickup service's student-first lock order. Use current
	// reads for all evidence even when prepare already opened a snapshot.
	db := tx.Clauses(clause.Locking{Strength: "UPDATE"}).Session(&gorm.Session{})
	var students []d.Student
	if err := db.Select("id, class_id").Where("kindergarten_id=? AND status=1 AND enroll_date<=?", k, day).Order("id").Find(&students).Error; err != nil {
		return err
	}
	classes := make(map[uint64]uint64, len(students))
	for _, s := range students {
		classes[s.ID] = s.ClassID
	}
	families, err := loadPickupFamilies(db, k)
	if err != nil {
		return err
	}
	skip := map[uint64]bool{}
	if err := skipManualHandoffs(db, k, day, skip); err != nil {
		return err
	}
	var leaves []uint64
	if err := db.Model(&d.LeaveRequest{}).Where("kindergarten_id=? AND status IN ? AND start_date<=? AND end_date>=?", k, []d.LeaveStatus{d.LeaveStatusPending, d.LeaveStatusApproved}, day, day).Pluck("student_id", &leaves).Error; err != nil {
		return err
	}
	for _, id := range leaves {
		skip[id] = true
	}
	var rows []d.Attendance
	var moves []d.PickupRecord
	var checks []d.MorningHealthCheck
	for _, dest := range []any{&rows, &moves, &checks} {
		if err := db.Where("kindergarten_id=? AND date=?", k, day).Find(dest).Error; err != nil {
			return err
		}
	}
	attendance := make(map[uint64]d.Attendance, len(rows))
	drops := make(map[uint64]d.PickupRecord, len(moves))
	health := make(map[uint64]d.MorningHealthCheck, len(checks))
	for _, a := range rows {
		attendance[a.StudentID] = a
	}
	for _, p := range moves {
		if p.Type != d.PickupTypeDropOff || drops[p.StudentID].ID != 0 {
			skip[p.StudentID] = true
		}
		drops[p.StudentID] = p
	}
	for _, c := range checks {
		if health[c.StudentID].ID != 0 {
			skip[c.StudentID] = true
		}
		health[c.StudentID] = c
	}
	var out []d.PickupRecord
	done := true
	for _, g := range r.Groups {
		for j, id := range g.Students {
			due := departureTime(day, j)
			if due.After(run.CreatedAt) {
				done = false
				continue
			}
			drop := drops[id]
			if skip[id] || classes[id] != g.Class || drop.ClassID != g.Class || drop.OperatorID != g.Teacher || attendance[id].ID == 0 || health[id].ID == 0 {
				continue
			}
			f := families[id]
			grant := f.uniquePickup(due)
			if grant == nil {
				continue
			}
			key, err := newPendingPickup(original, f, grant, due).proof(attendance[id], drop, health[id])
			if err == nil && slots[key] == drop.ID {
				out = append(out, departureRecord(drop, grant, due))
				skip[id] = true
			}
		}
	}
	if len(out) != 0 {
		if err := tx.CreateInBatches(&out, 150).Error; err != nil {
			return err
		}
	}
	// Once every departure time has passed, skipped children stay manual.
	if done {
		return save(closed, run.ID)
	}
	return nil
}
