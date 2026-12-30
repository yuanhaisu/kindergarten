package authharness_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/service"
)

func (g *businessGarden) pendingHealthPhoto(t *testing.T) (string, string) {
	t.Helper()
	h := g.h
	check := &domain.MorningHealthCheck{
		KindergartenID: g.kg.ID, ClassID: g.child.ClassID, StudentID: g.child.ID,
		PickupRecordID: g.child.ID, Date: "2026-12-01",
	}
	require.NoError(t, h.DB.Create(check).Error)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.HealthCheckMedia{}, "check_id=?", check.ID)
		h.HardDelete(t, check, "id=?", check.ID)
		h.HardDelete(t, &domain.File{}, "kindergarten_id=?", g.kg.ID)
	})
	claims, err := auth.ParseAccess(h.Secret, g.teacher.Token)
	require.NoError(t, err)
	ctx, err := h.Auth.DedicatedRequest(context.Background(), claims)
	require.NoError(t, err)
	files := service.NewFileService(repository.NewFileRepo(h.DB), &mediaStore{}, mediaModules{})
	file, err := files.Upload(ctx, g.teacherID, g.kg.ID, mediaFile(t), "health")
	require.NoError(t, err)
	path := fmt.Sprintf("/api/v1/doctor/health/check/%d", check.ID)
	expectBusiness(t, h.PostJSONWithToken(t, path+"/media", g.teacher.Token, gin.H{"file_id": file.ID, "category": "skin"}), 200, nil)
	return path, file.FileURL
}

func requireHealthPhoto(t *testing.T, got service.HealthCheckDetail, key string, status domain.HealthCheckStatus, start time.Time) {
	t.Helper()
	require.Equal(t, int8(status), got.CheckStatus)
	require.Len(t, got.Media, 1)
	item := got.Media[0]
	require.Equal(t, "skin", item.Category)
	require.True(t, item.FileURL != "" && item.ThumbURL != "", "expected both signed health photo URLs")
	end := time.Now()
	growthPhotoExpiry(t, item.FileURL, key, "", start, end)
	growthPhotoExpiry(t, item.ThumbURL, key, "image/resize,w_200", start, end)
}

func TestDedicatedHealthSubmitReturnsCurrentPhoto(t *testing.T) {
	lab := newBusinessLab(t)
	a, b := lab.bindPair(uniqueOpenID("health"))
	for _, tc := range []struct {
		name     string
		g, other *businessGarden
		body     gin.H
		status   domain.HealthCheckStatus
	}{
		{"complete", a, b, gin.H{"temperature": 36.6, "overall_status": 0}, domain.HealthCheckCompleted},
		{"skip", b, a, gin.H{"skip": true}, domain.HealthCheckSkipped},
	} {
		t.Run(tc.name, func(t *testing.T) {
			g, h := tc.g, lab.h
			path, key := g.pendingHealthPhoto(t)
			expectBusiness(t, h.PutJSONWithToken(t, path, tc.other.teacher.Token, tc.body), 404, nil)
			var before, after service.HealthCheckDetail
			start := time.Now()
			expectBusiness(t, h.Get(t, path, g.teacher.Token), 200, &before)
			requireHealthPhoto(t, before, key, domain.HealthCheckPending, start)
			var result service.HealthCheckSubmitResult
			start = time.Now()
			expectBusiness(t, h.PutJSONWithToken(t, path, g.teacher.Token, tc.body), 200, &result)
			require.NotNil(t, result.HealthCheckDetail)
			requireHealthPhoto(t, *result.HealthCheckDetail, key, tc.status, start)
			start = time.Now()
			expectBusiness(t, h.Get(t, path, g.teacher.Token), 200, &after)
			requireHealthPhoto(t, after, key, tc.status, start)
		})
	}
}

func TestDedicatedHealthSubmitRequiresClassBeforeWrite(t *testing.T) {
	lab := newBusinessLab(t)
	a, b := lab.bindPair(uniqueOpenID("health-assignment"))
	for _, tc := range []struct {
		name string
		g    *businessGarden
		body gin.H
	}{
		{"complete", a, gin.H{"temperature": 36.6}},
		{"skip", b, gin.H{"skip": true}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			h, g := lab.h, tc.g
			path, key := g.pendingHealthPhoto(t)
			other := seedSupportChild(t, h, g.kg, g.parentID, "still-teaching")
			assigned := &domain.ClassTeacher{UserID: g.teacherID, ClassID: other.ClassID, Status: 1, Title: domain.TeacherTitleHead}
			require.NoError(t, h.DB.Create(assigned).Error)
			t.Cleanup(func() { h.HardDelete(t, assigned, "id=?", assigned.ID) })
			set := func(status int) {
				r := h.DB.Model(&domain.ClassTeacher{}).Where("user_id=? AND class_id=?", g.teacherID, g.child.ClassID).Update("status", status)
				require.NoError(t, r.Error)
				require.EqualValues(t, 1, r.RowsAffected)
			}
			set(2)
			expectBusiness(t, h.Get(t, path, g.teacher.Token), 404, nil)
			denied := h.PutJSONWithToken(t, path, g.teacher.Token, tc.body)
			set(1)
			start := time.Now()
			var got service.HealthCheckDetail
			expectBusiness(t, h.Get(t, path, g.teacher.Token), 200, &got)
			requireHealthPhoto(t, got, key, domain.HealthCheckPending, start)
			expectBusiness(t, denied, 404, nil)
		})
	}
}

func TestDedicatedHealthAssignedQueue(t *testing.T) {
	lab := newBusinessLab(t)
	g, _ := lab.bindPair(uniqueOpenID("health-queue"))
	h := lab.h
	teacher := g.teacher.Token
	second := seedSupportChild(t, h, g.kg, g.parentID, "additional")
	link := &domain.ClassTeacher{UserID: g.teacherID, ClassID: second.ClassID, Status: 1, Title: domain.TeacherTitleHead}
	require.NoError(t, h.DB.Create(link).Error)
	t.Cleanup(func() { h.HardDelete(t, link, "id=?", link.ID) })
	third := seedSupportChild(t, h, g.kg, g.parentID, "unassigned")
	day := time.Date(2026, 12, 1, 12, 0, 0, 0, time.Local)
	drop := func(s *domain.Student) uint64 {
		p := &domain.PickupRecord{KindergartenID: g.kg.ID, ClassID: s.ClassID, StudentID: s.ID,
			Date: day, Type: domain.PickupTypeDropOff, Method: domain.PickupMethodManual,
			OperatorID: g.teacherID, RecordedAt: day}
		require.NoError(t, h.DB.Create(p).Error)
		t.Cleanup(func() { h.HardDelete(t, p, "id=?", p.ID) })
		return p.ID
	}
	a, b, c := drop(&g.child), drop(second), drop(third)
	t.Cleanup(func() {
		h.HardDelete(t, &domain.MorningHealthCheck{}, "kindergarten_id=?", g.kg.ID)
		h.HardDelete(t, &domain.HealthCheckBatch{}, "kindergarten_id=?", g.kg.ID)
	})
	date := day.Format("2006-01-02")
	const root = "/api/v1/doctor/health"
	queue := func(t *testing.T, ids ...uint64) {
		var q service.HealthCheckQueueResult
		expectBusiness(t, h.Get(t, root+"/queue?date="+date, teacher), 200, &q)
		got := []uint64{}
		for _, v := range q.List {
			got = append(got, v.PickupRecordID)
		}
		require.ElementsMatch(t, ids, got)
	}
	t.Run("queue", func(t *testing.T) { queue(t, a, b) })
	t.Run("stats", func(t *testing.T) {
		var stats service.HealthStatsResp
		expectBusiness(t, h.Get(t, root+"/today/stats?date="+date, teacher), 200, &stats)
		require.EqualValues(t, 2, stats.TotalStudents)
		require.Len(t, stats.ByClass, 2)
	})
	t.Run("ensure", func(t *testing.T) {
		for _, id := range []uint64{a, b} {
			expectBusiness(t, h.PostJSONWithToken(t, root+"/check/ensure", teacher, gin.H{"date": date, "pickup_record_id": id}), 200, nil)
		}
		expectBusiness(t, h.PostJSONWithToken(t, root+"/check/ensure", teacher, gin.H{"date": date, "pickup_record_id": c}), 404, nil)
	})
	body := gin.H{"date": date, "idempotency_key": "health-queue", "items": []gin.H{
		{"pickup_record_id": a, "temperature": 36.6}, {"pickup_record_id": b, "temperature": 36.7}, {"pickup_record_id": c, "temperature": 36.8},
	}}
	submit := func(t *testing.T, status int) service.HealthCheckBatchResult {
		var result service.HealthCheckBatchResult
		expectBusiness(t, h.PostJSONWithToken(t, root+"/checks/batch", teacher, body), status, &result)
		return result
	}
	t.Run("one-operator-two-classes", func(t *testing.T) {
		out := submit(t, 200)
		require.Equal(t, 2, out.SuccessCount)
		require.Equal(t, []uint64{c}, out.FailedPickupRecordIDs)
		require.Equal(t, "HEALTH_CHECK_QUEUE_ITEM_NOT_FOUND", out.Results[2].ErrorCode)
		require.Zero(t, out.Results[2].CheckID)
		require.True(t, submit(t, 200).Deduplicated)
	})
	t.Run("graduated-child", func(t *testing.T) {
		set := func(status int8) {
			r := h.DB.Model(&domain.Student{}).Where("id=? AND kindergarten_id=?", second.ID, g.kg.ID).Update("status", status)
			require.NoError(t, r.Error)
			require.EqualValues(t, 1, r.RowsAffected)
		}
		defer set(1)
		set(2)
		queue(t, a)
		submit(t, 404)
		expectBusiness(t, h.PostJSONWithToken(t, root+"/check/ensure", teacher, gin.H{"date": date, "pickup_record_id": b}), 404, nil)
	})
	t.Run("lost-one-class", func(t *testing.T) {
		update := h.DB.Model(&domain.MorningHealthCheck{}).Where("pickup_record_id=? AND kindergarten_id=?", b, g.kg.ID).Update("symptom_tags", "test")
		require.NoError(t, update.Error)
		require.EqualValues(t, 1, update.RowsAffected)
		checkStats := func(n int) {
			var stats service.HealthStatsResp
			expectBusiness(t, h.Get(t, root+"/today/stats?date="+date, teacher), 200, &stats)
			require.Len(t, stats.Symptoms, n)
			require.EqualValues(t, 1+n, stats.TotalStudents)
		}
		checkStats(1)
		require.NoError(t, h.DB.Model(link).Update("status", 2).Error)
		checkStats(0)
		submit(t, 404)
		queue(t, a)
	})
}

func TestDedicatedHealthLateEnrollment(t *testing.T) {
	for _, action := range []string{"ensure", "complete", "skip", "batch-create", "batch-complete"} {
		for _, change := range []string{"move", "graduate"} {
			t.Run(action+"/"+change, func(t *testing.T) {
				lab := newBusinessLab(t)
				g, _ := lab.bindPair(uniqueOpenID("late-health"))
				h := lab.h
				other := seedSupportChild(t, h, g.kg, g.parentID, "destination")
				day := time.Date(2026, 12, 1, 12, 0, 0, 0, time.Local)
				pickup := &domain.PickupRecord{KindergartenID: g.kg.ID, ClassID: g.child.ClassID, StudentID: g.child.ID,
					Date: day, Type: domain.PickupTypeDropOff, Method: domain.PickupMethodManual,
					OperatorID: g.teacherID, RecordedAt: day}
				require.NoError(t, h.DB.Create(pickup).Error)
				t.Cleanup(func() {
					h.HardDelete(t, &domain.HealthCheckBatch{}, "kindergarten_id=?", g.kg.ID)
					h.HardDelete(t, &domain.MorningHealthCheck{}, "pickup_record_id=?", pickup.ID)
					h.HardDelete(t, pickup, "id=?", pickup.ID)
				})
				const date = "2026-12-01"
				check := &domain.MorningHealthCheck{KindergartenID: g.kg.ID, ClassID: g.child.ClassID, StudentID: g.child.ID, PickupRecordID: pickup.ID, Date: date}
				onCreate := action == "ensure" || action == "batch-create"
				callback := h.DB.Callback().Update()
				if onCreate {
					callback = h.DB.Callback().Create()
				} else {
					require.NoError(t, h.DB.Create(check).Error)
				}
				// A different connection commits the enrollment change after the service
				// selected its target, just before the transaction's final write guard.
				const hook = "dmp_test:health_late_enrollment"
				fired := false
				require.NoError(t, callback.Before("kindergarten:dedicated_write").Register(hook, func(q *gorm.DB) {
					if fired || q.Statement.Table != "morning_health_checks" {
						return
					}
					fired = true
					col, next := "class_id", other.ClassID
					if change == "graduate" {
						col, next = "status", 2
					}
					r := h.DB.Model(&domain.Student{}).Where("id=? AND kindergarten_id=? AND class_id=? AND status=1", g.child.ID, g.kg.ID, g.child.ClassID).Update(col, next)
					require.NoError(t, r.Error)
					require.EqualValues(t, 1, r.RowsAffected)
				}))
				t.Cleanup(func() {
					require.NoError(t, callback.Remove(hook))
					require.NoError(t, h.DB.Model(&domain.Student{}).Where("id=? AND kindergarten_id=?", g.child.ID, g.kg.ID).Updates(map[string]any{"class_id": g.child.ClassID, "status": 1}).Error)
				})
				t.Cleanup(func() {
					require.True(t, fired)
					var rows []domain.MorningHealthCheck
					require.NoError(t, h.DB.Unscoped().Where("pickup_record_id=?", pickup.ID).Find(&rows).Error)
					if onCreate {
						require.Empty(t, rows)
					} else {
						require.Len(t, rows, 1)
						require.Equal(t, domain.HealthCheckPending, rows[0].CheckStatus)
						require.Nil(t, rows[0].Temperature)
					}
				})
				const root = "/api/v1/doctor/health"
				token := g.teacher.Token
				switch action {
				case "ensure":
					expectBusiness(t, h.PostJSONWithToken(t, root+"/check/ensure", token, gin.H{"date": date, "pickup_record_id": pickup.ID}), 401, nil)
				case "skip", "complete":
					body := gin.H{"temperature": 36.5}
					if action == "skip" {
						body = gin.H{"skip": true}
					}
					expectBusiness(t, h.PutJSONWithToken(t, fmt.Sprintf("%s/check/%d", root, check.ID), token, body), 401, nil)
				default:
					var result service.HealthCheckBatchResult
					payload := gin.H{"date": date, "idempotency_key": "health-late", "items": []gin.H{{"pickup_record_id": pickup.ID, "temperature": 36.6}}}
					expectBusiness(t, h.PostJSONWithToken(t, root+"/checks/batch", token, payload), 200, &result)
					require.Zero(t, result.SuccessCount)
					require.Len(t, result.Results, 1)
					require.Zero(t, result.Results[0].CheckID)
					require.Equal(t, "HEALTH_CHECK_QUEUE_ITEM_NOT_FOUND", result.Results[0].ErrorCode)
				}

			})
		}
	}
}

func TestDedicatedHealthConcurrentDecision(t *testing.T) {
	for _, action := range []string{"skip-after-completion", "batch-after-skip"} {
		t.Run(action, func(t *testing.T) {
			lab := newBusinessLab(t)
			g, _ := lab.bindPair(uniqueOpenID("health-status"))
			h := lab.h
			day := time.Date(2026, 12, 1, 12, 0, 0, 0, time.Local)
			pickup := &domain.PickupRecord{KindergartenID: g.kg.ID, ClassID: g.child.ClassID, StudentID: g.child.ID,
				Date: day, Type: domain.PickupTypeDropOff, Method: domain.PickupMethodManual, OperatorID: g.teacherID, RecordedAt: day}
			require.NoError(t, h.DB.Create(pickup).Error)
			t.Cleanup(func() {
				h.HardDelete(t, &domain.HealthCheckBatch{}, "kindergarten_id=?", g.kg.ID)
				h.HardDelete(t, &domain.MorningHealthCheck{}, "pickup_record_id=?", pickup.ID)
				h.HardDelete(t, pickup, "id=?", pickup.ID)
			})
			const date = "2026-12-01"
			check := domain.MorningHealthCheck{KindergartenID: g.kg.ID, ClassID: g.child.ClassID, StudentID: g.child.ID, PickupRecordID: pickup.ID, Date: date}
			require.NoError(t, h.DB.Create(&check).Error)
			const hook = "dmp_test:health_concurrent_decision"
			cb := h.DB.Callback().Update()
			first := domain.HealthCheckCompleted
			if action == "batch-after-skip" {
				first = domain.HealthCheckSkipped
			}
			fired := false
			require.NoError(t, cb.Before("kindergarten:dedicated_write").Register(hook, func(q *gorm.DB) {
				if fired || q.Statement.Table != "morning_health_checks" {
					return
				}
				fired = true
				res := h.DB.Model(&check).Updates(map[string]any{"check_status": first, "remark": "first decision"})
				require.NoError(t, res.Error)
				require.EqualValues(t, 1, res.RowsAffected)
			}))
			t.Cleanup(func() {
				require.NoError(t, cb.Remove(hook))
				require.True(t, fired)
				var current domain.MorningHealthCheck
				require.NoError(t, h.DB.First(&current, check.ID).Error)
				require.Equal(t, first, current.CheckStatus)
				require.Equal(t, "first decision", current.Remark)
			})
			const root = "/api/v1/doctor/health"
			if action == "skip-after-completion" {
				expectBusiness(t, h.PutJSONWithToken(t, fmt.Sprintf("%s/check/%d", root, check.ID), g.teacher.Token, gin.H{"skip": true}), 422, nil)
			} else {
				var result service.HealthCheckBatchResult
				payload := gin.H{"date": date, "idempotency_key": "health-batch", "items": []gin.H{{"pickup_record_id": pickup.ID, "temperature": 36.6}}}
				expectBusiness(t, h.PostJSONWithToken(t, root+"/checks/batch", g.teacher.Token, payload), 200, &result)
				require.Zero(t, result.SuccessCount)
				require.Len(t, result.Results, 1)
				require.Equal(t, "HEALTH_CHECK_ALREADY_COMPLETED", result.Results[0].ErrorCode)
			}
		})
	}
}
