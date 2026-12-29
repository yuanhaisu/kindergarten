package authharness_test

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/go-sql-driver/mysql"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
)

func TestDedicatedHealthBatchLateEnrollment(t *testing.T) {
	lab := newBusinessLab(t)
	g, _ := lab.bindPair(uniqueOpenID("late-health-batch"))
	h := lab.h
	other := seedSupportChild(t, h, g.kg, g.parentID, "destination")
	day := time.Date(2026, 12, 1, 12, 0, 0, 0, time.Local)
	const date = "2026-12-01"
	const path = "/api/v1/doctor/health/checks/batch"
	const noCheck domain.HealthCheckStatus = -1
	drop := func(t *testing.T, s *domain.Student, status domain.HealthCheckStatus) uint64 {
		t.Helper()
		p := &domain.PickupRecord{KindergartenID: g.kg.ID, ClassID: s.ClassID, StudentID: s.ID, Date: day,
			Type: domain.PickupTypeDropOff, Method: domain.PickupMethodManual, OperatorID: g.teacherID, RecordedAt: day}
		require.NoError(t, h.DB.Create(p).Error)
		t.Cleanup(func() {
			h.HardDelete(t, &domain.MorningHealthCheck{}, "pickup_record_id=?", p.ID)
			h.HardDelete(t, p, "id=?", p.ID)
		})
		if status != noCheck {
			check := &domain.MorningHealthCheck{KindergartenID: g.kg.ID, ClassID: s.ClassID, StudentID: s.ID,
				PickupRecordID: p.ID, Date: date, CheckStatus: status}
			require.NoError(t, h.DB.Create(check).Error)
		}
		return p.ID
	}
	t.Cleanup(func() { h.HardDelete(t, &domain.HealthCheckBatch{}, "kindergarten_id=?", g.kg.ID) })
	submit := func(t *testing.T, body gin.H, status int) service.HealthCheckBatchResult {
		t.Helper()
		var result service.HealthCheckBatchResult
		expectBusiness(t, h.PostJSONWithToken(t, path, g.teacher.Token, body), status, &result)
		return result
	}
	for _, tc := range []struct {
		name            string
		status          domain.HealthCheckStatus
		graduate, first bool
	}{
		{"completed-moved", domain.HealthCheckCompleted, false, false},
		{"skipped-graduated", domain.HealthCheckSkipped, true, false},
		{"pending-moved", domain.HealthCheckPending, false, false},
		{"missing-graduated", noCheck, true, false},
		{"first-moved-during-second", domain.HealthCheckPending, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			child := seedSupportChild(t, h, g.kg, g.parentID, tc.name)
			link := &domain.ClassTeacher{UserID: g.teacherID, ClassID: child.ClassID, Status: 1, Title: domain.TeacherTitleHead}
			require.NoError(t, h.DB.Create(link).Error)
			t.Cleanup(func() { h.HardDelete(t, link, "id=?", link.ID) })
			kept, lost := drop(t, &g.child, domain.HealthCheckPending), drop(t, child, tc.status)
			items := []gin.H{{"pickup_record_id": kept, "temperature": 36.5}, {"pickup_record_id": lost, "temperature": 36.6}}
			index := 1
			if tc.first {
				items[0], items[1] = items[1], items[0]
				index = 0
			}
			body := gin.H{"date": date, "idempotency_key": tc.name, "items": items}
			// Commit the enrollment change on another connection while the unaffected
			// child is being submitted, after the full queue was loaded.
			const hook = "dmp_test:health_batch_late_enrollment"
			cb := h.DB.Callback().Update()
			fired, writes := false, 0
			require.NoError(t, cb.Before("kindergarten:dedicated_write").Register(hook, func(q *gorm.DB) {
				if fired || q.Statement.Table != "morning_health_checks" {
					return
				}
				writes++
				if tc.first && writes == 1 {
					return
				}
				fired = true
				col, value := "class_id", other.ClassID
				if tc.graduate {
					col, value = "status", 2
				}
				r := h.DB.Model(&domain.Student{}).Where("id=? AND kindergarten_id=? AND class_id=? AND status=1", child.ID, g.kg.ID, child.ClassID).Update(col, value)
				require.NoError(t, r.Error)
				require.EqualValues(t, 1, r.RowsAffected)
			}))
			t.Cleanup(func() { require.NoError(t, cb.Remove(hook)) })
			got := submit(t, body, 200)
			require.True(t, fired)
			require.Len(t, got.Results, 2)
			require.Equal(t, service.HealthCheckBatchItemResult{
				PickupRecordID: lost, ErrorCode: "HEALTH_CHECK_QUEUE_ITEM_NOT_FOUND", Message: "该送入记录不在当前班级/日期队列中",
			}, got.Results[index])
			require.Equal(t, kept, got.Results[1-index].PickupRecordID)
			require.NotZero(t, got.Results[1-index].CheckID)
			require.True(t, got.Results[1-index].Success)
			require.Equal(t, 1, got.SuccessCount)
			require.Equal(t, 1, got.FailureCount)
			require.Equal(t, []uint64{lost}, got.FailedPickupRecordIDs)
			require.False(t, got.Deduplicated)
			var batch domain.HealthCheckBatch
			require.NoError(t, h.DB.Where("kindergarten_id=? AND operator_id=? AND idempotency_key=?", g.kg.ID, g.teacherID, tc.name).First(&batch).Error)
			var saved service.HealthCheckBatchResult
			require.NoError(t, json.Unmarshal([]byte(batch.ResponseJSON), &saved))
			require.Equal(t, got, saved)
			got.Deduplicated = true
			require.Equal(t, got, submit(t, body, 200))
			var rows []domain.MorningHealthCheck
			require.NoError(t, h.DB.Unscoped().Where("pickup_record_id=?", lost).Find(&rows).Error)
			if tc.status == noCheck {
				require.Empty(t, rows)
			} else {
				require.Len(t, rows, 1)
				want := tc.status
				if tc.first {
					want = domain.HealthCheckCompleted
				}
				require.Equal(t, want, rows[0].CheckStatus)
			}
		})
	}

	// Even a batch that reuses a completed result must keep the enrollment
	// and teaching assignment stable through the snapshot insert.
	t.Run("save", func(t *testing.T) {
		pickup := drop(t, &g.child, domain.HealthCheckCompleted)
		body := gin.H{"date": date, "idempotency_key": "late-save", "items": []gin.H{{"pickup_record_id": pickup}}}
		contend := func(query string, id uint64) error {
			ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
			defer cancel()
			return h.DB.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
				var row uint64
				return tx.Raw(query+" FOR UPDATE NOWAIT", id).Row().Scan(&row)
			})
		}
		const hook = "dmp_test:health_batch_before_insert"
		cb := h.DB.Callback().Create()
		var conflicts []error
		require.NoError(t, cb.Before("gorm:create").Register(hook, func(q *gorm.DB) {
			if q.Statement.Table == "health_check_batches" && q.Error == nil {
				conflicts = append(conflicts,
					contend("SELECT id FROM students WHERE id=?", g.child.ID),
					contend("SELECT id FROM class_teachers WHERE class_id=? AND status=1", g.child.ClassID),
					contend("SELECT id FROM pickup_records WHERE id=?", pickup),
					contend("SELECT id FROM morning_health_checks WHERE pickup_record_id=?", pickup))
			}
		}))
		t.Cleanup(func() { require.NoError(t, cb.Remove(hook)) })
		unchanged := lab.unchanged(t, businessRows{"health_check_batches", "kindergarten_id=?", g.kg.ID})
		restore := changeWriteProof(t, g.dmpGarden, "health_check_batches", g.app("teacher")+".1", nil)
		submit(t, body, 503)
		unchanged()
		restore()
		got := submit(t, body, 200)
		require.Equal(t, 1, got.SuccessCount)
		require.True(t, got.Results[0].AlreadyCompleted)
		require.Len(t, conflicts, 4)
		for _, err := range conflicts {
			var busy *mysql.MySQLError
			require.ErrorAs(t, err, &busy)
			require.EqualValues(t, 3572, busy.Number) // ER_LOCK_NOWAIT
		}
	})

	t.Run("replay-proof", func(t *testing.T) {
		pickup := drop(t, &g.child, domain.HealthCheckCompleted)
		body := gin.H{"date": date, "idempotency_key": "late-replay", "items": []gin.H{{"pickup_record_id": pickup}}}
		want := submit(t, body, 200)
		require.Equal(t, 1, want.SuccessCount)
		unchanged := lab.unchanged(t, businessRows{"health_check_batches", "kindergarten_id=?", g.kg.ID},
			businessRows{"morning_health_checks", "pickup_record_id=?", pickup})
		proof := filepath.Join(g.directory, g.app("teacher")+".1.json")
		original, err := os.ReadFile(proof)
		require.NoError(t, err)
		restore := func() { require.NoError(t, os.WriteFile(proof, original, 0600)) }
		t.Cleanup(restore)
		const hook = "dmp_test:health_batch_replay_proof"
		cb := h.DB.Callback().Query()
		fired := false
		require.NoError(t, cb.After("gorm:query").Register(hook, func(q *gorm.DB) {
			// Withdraw only this garden's release after the replay reads the queue.
			if !fired && strings.Contains(q.Statement.SQL.String(), "pickup_records") {
				fired = true
				require.NoError(t, os.Remove(proof))
			}
		}))
		t.Cleanup(func() { require.NoError(t, cb.Remove(hook)) })
		submit(t, body, 503)
		require.True(t, fired)
		unchanged()
		restore()
		want.Deduplicated = true
		require.Equal(t, want, submit(t, body, 200))
		unchanged()
	})

	t.Run("move-after-loading-snapshot", func(t *testing.T) {
		pickup := drop(t, &g.child, domain.HealthCheckCompleted)
		body := gin.H{"date": date, "idempotency_key": "replay-move", "items": []gin.H{{"pickup_record_id": pickup}}}
		want := submit(t, body, 200)
		require.Equal(t, 1, want.SuccessCount)
		unchanged := lab.unchanged(t, businessRows{"health_check_batches", "kindergarten_id=?", g.kg.ID},
			businessRows{"morning_health_checks", "pickup_record_id=?", pickup})
		move := func(class uint64) {
			r := h.DB.Model(&domain.Student{}).Where("id=? AND kindergarten_id=?", g.child.ID, g.kg.ID).Update("class_id", class)
			require.NoError(t, r.Error)
		}
		t.Cleanup(func() { move(g.child.ClassID) })
		const hook = "dmp_test:health_batch_replay_move"
		cb := h.DB.Callback().Query()
		fired := false
		require.NoError(t, cb.After("gorm:query").Register(hook, func(q *gorm.DB) {
			if !fired && q.Statement.Table == "health_check_batches" && q.RowsAffected == 1 {
				fired = true
				move(other.ClassID)
			}
		}))
		t.Cleanup(func() { require.NoError(t, cb.Remove(hook)) })
		submit(t, body, 404)
		require.True(t, fired)
		unchanged()
		move(g.child.ClassID)
		want.Deduplicated = true
		require.Equal(t, want, submit(t, body, 200))
		unchanged()
	})
}
