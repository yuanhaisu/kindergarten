package service

import (
	"context"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

const (
	healthBatchKG      uint64 = 992201
	healthBatchClass   uint64 = 992202
	healthBatchDoctor  uint64 = 992203
	healthBatchParent  uint64 = 992204
	healthBatchStudent uint64 = 992210
	healthBatchPickup  uint64 = 992220
	healthBatchCheck   uint64 = 992230
)

type healthBatchFixture struct {
	db   *gorm.DB
	svc  *HealthCheckService
	date string
}

func newHealthBatchFixture(t *testing.T) *healthBatchFixture {
	t.Helper()
	db := openHealthTestDB(t)
	date := time.Now().Format("2006-01-02")

	cleanup := func() {
		db.Unscoped().Where("kindergarten_id = ? AND operator_id = ?", healthBatchKG, healthBatchDoctor).Delete(&domain.HealthCheckBatch{})
		db.Unscoped().Where("user_id = ?", healthBatchParent).Delete(&domain.Message{})
		db.Unscoped().Where("check_id IN (?)", db.Model(&domain.MorningHealthCheck{}).Select("id").Where("kindergarten_id = ?", healthBatchKG)).Delete(&domain.HealthCheckMedia{})
		db.Unscoped().Where("kindergarten_id = ?", healthBatchKG).Delete(&domain.MorningHealthCheck{})
		db.Unscoped().Where("id IN ?", []uint64{healthBatchPickup, healthBatchPickup + 1, healthBatchPickup + 2}).Delete(&domain.PickupRecord{})
		db.Unscoped().Where("student_id IN ?", []uint64{healthBatchStudent, healthBatchStudent + 1, healthBatchStudent + 2}).Delete(&domain.StudentParent{})
		db.Unscoped().Where("id IN ?", []uint64{healthBatchStudent, healthBatchStudent + 1, healthBatchStudent + 2}).Delete(&domain.Student{})
		db.Unscoped().Where("id = ?", healthBatchClass).Delete(&domain.Class{})
		db.Unscoped().Where("id IN ?", []uint64{healthBatchDoctor, healthBatchParent}).Delete(&domain.User{})
		db.Unscoped().Where("id = ?", healthBatchKG).Delete(&domain.Kindergarten{})
	}
	t.Cleanup(cleanup)
	cleanup()

	require.NoError(t, db.Create(&domain.Kindergarten{BaseModel: domain.BaseModel{ID: healthBatchKG}, Name: "批量晨检测试园"}).Error)
	require.NoError(t, db.Create(&domain.User{BaseModel: domain.BaseModel{ID: healthBatchDoctor}, Nickname: "保健医", Phone: "13900009201", PasswordHash: "x"}).Error)
	require.NoError(t, db.Create(&domain.User{BaseModel: domain.BaseModel{ID: healthBatchParent}, Nickname: "家长", Phone: "13900009202", PasswordHash: "x"}).Error)
	require.NoError(t, db.Create(&domain.Class{BaseModel: domain.BaseModel{ID: healthBatchClass}, KindergartenID: healthBatchKG, Name: "批量晨检班", Grade: "小班"}).Error)
	for i := uint64(0); i < 3; i++ {
		studentID := healthBatchStudent + i
		require.NoError(t, db.Create(&domain.Student{
			SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: studentID}},
			KindergartenID:  healthBatchKG,
			ClassID:         healthBatchClass,
			Name:            "晨检幼儿",
			Birthday:        time.Date(2021, 1, 1, 0, 0, 0, 0, time.Local),
			EnrollDate:      time.Date(2024, 9, 1, 0, 0, 0, 0, time.Local),
			Status:          1,
		}).Error)
		require.NoError(t, db.Create(&domain.StudentParent{
			BaseModel: domain.BaseModel{ID: healthBatchCheck + 10 + i},
			StudentID: studentID,
			UserID:    healthBatchParent,
			Relation:  domain.RelationMother,
		}).Error)
		require.NoError(t, db.Create(&domain.PickupRecord{
			BaseModel:      domain.BaseModel{ID: healthBatchPickup + i},
			KindergartenID: healthBatchKG,
			ClassID:        healthBatchClass,
			StudentID:      studentID,
			Date:           time.Now(),
			Type:           domain.PickupTypeDropOff,
			Method:         domain.PickupMethodManual,
			OperatorID:     healthBatchDoctor,
			RecordedAt:     time.Now().Add(time.Duration(i) * time.Minute),
		}).Error)
	}

	return &healthBatchFixture{
		db:   db,
		svc:  NewHealthCheckService(db, repository.NewHealthCheckRepo(db), repository.NewMessageRepo(db), repository.NewFileRepo(db), healthPolicyStub{policy: HealthPolicy{FeverThreshold: DefaultFeverThreshold}}),
		date: date,
	}
}

func (f *healthBatchFixture) createCheck(t *testing.T, id, pickupID, studentID uint64, status domain.HealthCheckStatus, overall domain.HealthCheckOverall) {
	t.Helper()
	require.NoError(t, f.db.Create(&domain.MorningHealthCheck{
		SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: id}},
		KindergartenID:  healthBatchKG,
		ClassID:         healthBatchClass,
		StudentID:       studentID,
		PickupRecordID:  pickupID,
		Date:            f.date,
		CheckStatus:     status,
		OverallStatus:   overall,
	}).Error)
}

func TestHealthCheckBatch_PartialFailureRetriesOnlyFailedItems(t *testing.T) {
	f := newHealthBatchFixture(t)
	svc := NewHealthCheckService(f.db, repository.NewHealthCheckRepo(f.db), repository.NewMessageRepo(f.db), repository.NewFileRepo(f.db), healthPolicyStub{policy: HealthPolicy{TemperatureRequired: true, FeverThreshold: DefaultFeverThreshold}})
	temp := 36.5
	classID := healthBatchClass

	first, err := svc.SubmitBatch(context.Background(), healthBatchKG, healthBatchDoctor, SubmitHealthCheckBatchReq{
		Date:           f.date,
		ClassID:        &classID,
		IdempotencyKey: "batch-partial-1",
		Items: []SubmitHealthCheckBatchItem{
			{PickupRecordID: healthBatchPickup, SubmitHealthCheckReq: SubmitHealthCheckReq{OverallStatus: int8(domain.HealthOverallHealthy)}},
			{PickupRecordID: healthBatchPickup + 1, SubmitHealthCheckReq: SubmitHealthCheckReq{OverallStatus: int8(domain.HealthOverallHealthy), Temperature: &temp}},
		},
	})
	require.NoError(t, err)
	assert.Equal(t, 1, first.SuccessCount)
	assert.Equal(t, 1, first.FailureCount)
	assert.Equal(t, []uint64{healthBatchPickup}, first.FailedPickupRecordIDs)
	assert.Equal(t, "HEALTH_CHECK_TEMPERATURE_REQUIRED", first.Results[0].ErrorCode)

	retry, err := svc.SubmitBatch(context.Background(), healthBatchKG, healthBatchDoctor, SubmitHealthCheckBatchReq{
		Date:           f.date,
		ClassID:        &classID,
		IdempotencyKey: "batch-partial-1-retry",
		Items: []SubmitHealthCheckBatchItem{
			{PickupRecordID: healthBatchPickup, SubmitHealthCheckReq: SubmitHealthCheckReq{OverallStatus: int8(domain.HealthOverallHealthy), Temperature: &temp}},
		},
	})
	require.NoError(t, err)
	assert.Equal(t, 1, retry.SuccessCount)
	assert.Zero(t, retry.FailureCount)
	assert.False(t, retry.Deduplicated)

	var checks int64
	require.NoError(t, f.db.Model(&domain.MorningHealthCheck{}).Where("kindergarten_id = ?", healthBatchKG).Count(&checks).Error)
	assert.Equal(t, int64(2), checks, "失败项重试必须复用前向创建的晨检行")
	var completed int64
	require.NoError(t, f.db.Model(&domain.MorningHealthCheck{}).Where("kindergarten_id = ? AND check_status = ?", healthBatchKG, domain.HealthCheckCompleted).Count(&completed).Error)
	assert.Equal(t, int64(2), completed)
}

func TestHealthCheckBatch_DuplicateSubmitReplaysResultWithoutDuplicateMessages(t *testing.T) {
	f := newHealthBatchFixture(t)
	req := SubmitHealthCheckBatchReq{
		Date:           f.date,
		IdempotencyKey: "batch-duplicate-1",
		Items: []SubmitHealthCheckBatchItem{
			{PickupRecordID: healthBatchPickup, SubmitHealthCheckReq: SubmitHealthCheckReq{OverallStatus: int8(domain.HealthOverallObserve)}},
		},
	}
	first, err := f.svc.SubmitBatch(context.Background(), healthBatchKG, healthBatchDoctor, req)
	require.NoError(t, err)
	require.Len(t, first.Results, 1)
	assert.True(t, first.Results[0].Success)
	assert.Equal(t, 1, first.Results[0].NotifiedCount)

	replay, err := f.svc.SubmitBatch(context.Background(), healthBatchKG, healthBatchDoctor, req)
	require.NoError(t, err)
	assert.True(t, replay.Deduplicated)
	assert.Equal(t, first.Results[0].CheckID, replay.Results[0].CheckID)
	assert.Equal(t, first.Results[0].NotifiedCount, replay.Results[0].NotifiedCount)

	var messages int64
	require.NoError(t, f.db.Model(&domain.Message{}).Where("user_id = ?", healthBatchParent).Count(&messages).Error)
	assert.Equal(t, int64(1), messages)
	var batches int64
	require.NoError(t, f.db.Model(&domain.HealthCheckBatch{}).Where("kindergarten_id = ?", healthBatchKG).Count(&batches).Error)
	assert.Equal(t, int64(1), batches)
}

func TestHealthCheckBatch_IdempotencyKeyConflictAndDuplicateItemsAreRejected(t *testing.T) {
	f := newHealthBatchFixture(t)
	req := SubmitHealthCheckBatchReq{
		Date:           f.date,
		IdempotencyKey: "batch-key-conflict",
		Items: []SubmitHealthCheckBatchItem{
			{PickupRecordID: healthBatchPickup, SubmitHealthCheckReq: SubmitHealthCheckReq{OverallStatus: int8(domain.HealthOverallHealthy)}},
		},
	}
	_, err := f.svc.SubmitBatch(context.Background(), healthBatchKG, healthBatchDoctor, req)
	require.NoError(t, err)

	req.Items[0].OverallStatus = int8(domain.HealthOverallObserve)
	_, err = f.svc.SubmitBatch(context.Background(), healthBatchKG, healthBatchDoctor, req)
	require.ErrorIs(t, err, ErrHealthCheckBatchKeyConflict)

	duplicate := SubmitHealthCheckBatchReq{
		Date:           f.date,
		IdempotencyKey: "batch-duplicate-items",
		Items: []SubmitHealthCheckBatchItem{
			{PickupRecordID: healthBatchPickup + 1, SubmitHealthCheckReq: SubmitHealthCheckReq{OverallStatus: int8(domain.HealthOverallHealthy)}},
			{PickupRecordID: healthBatchPickup + 1, SubmitHealthCheckReq: SubmitHealthCheckReq{OverallStatus: int8(domain.HealthOverallHealthy)}},
		},
	}
	_, err = f.svc.SubmitBatch(context.Background(), healthBatchKG, healthBatchDoctor, duplicate)
	require.ErrorIs(t, err, ErrHealthCheckBatchInvalid)
}

func TestHealthCheckBatch_DirtyDataAndCrossTenantAreIsolated(t *testing.T) {
	f := newHealthBatchFixture(t)
	require.NoError(t, f.db.Create(&domain.MorningHealthCheck{
		SoftDeleteModel: domain.SoftDeleteModel{BaseModel: domain.BaseModel{ID: healthBatchCheck}},
		KindergartenID:  healthBatchKG,
		ClassID:         healthBatchClass,
		StudentID:       healthBatchStudent + 1,
		PickupRecordID:  healthBatchPickup + 2,
		Date:            f.date,
		CheckStatus:     domain.HealthCheckPending,
	}).Error)

	result, err := f.svc.SubmitBatch(context.Background(), healthBatchKG, healthBatchDoctor, SubmitHealthCheckBatchReq{
		Date:           f.date,
		IdempotencyKey: "batch-dirty-data",
		Items: []SubmitHealthCheckBatchItem{
			{PickupRecordID: healthBatchPickup + 2, SubmitHealthCheckReq: SubmitHealthCheckReq{OverallStatus: int8(domain.HealthOverallHealthy)}},
		},
	})
	require.NoError(t, err)
	require.Len(t, result.Results, 1)
	assert.False(t, result.Results[0].Success)
	assert.Equal(t, "HEALTH_CHECK_DATA_CONFLICT", result.Results[0].ErrorCode)

	crossTenant, err := f.svc.SubmitBatch(context.Background(), healthBatchKG+999, healthBatchDoctor, SubmitHealthCheckBatchReq{
		Date:           f.date,
		IdempotencyKey: "batch-cross-tenant",
		Items: []SubmitHealthCheckBatchItem{
			{PickupRecordID: healthBatchPickup, SubmitHealthCheckReq: SubmitHealthCheckReq{OverallStatus: int8(domain.HealthOverallHealthy)}},
		},
	})
	require.NoError(t, err)
	require.Len(t, crossTenant.Results, 1)
	assert.False(t, crossTenant.Results[0].Success)
	assert.Equal(t, "HEALTH_CHECK_QUEUE_ITEM_NOT_FOUND", crossTenant.Results[0].ErrorCode)

	var unchanged domain.MorningHealthCheck
	require.NoError(t, f.db.Where("id = ?", healthBatchCheck).First(&unchanged).Error)
	assert.Equal(t, domain.HealthCheckPending, unchanged.CheckStatus)
	assert.Equal(t, healthBatchStudent+1, unchanged.StudentID)
}

func TestHealthCheckEnsure_NullQueueRowCreatesIdempotentPendingCheck(t *testing.T) {
	f := newHealthBatchFixture(t)
	beforePickups := int64(0)
	require.NoError(t, f.db.Model(&domain.PickupRecord{}).Where("kindergarten_id = ?", healthBatchKG).Count(&beforePickups).Error)

	first, err := f.svc.EnsureCheckByPickupRecordID(context.Background(), healthBatchKG, healthBatchDoctor, f.date, healthBatchPickup)
	require.NoError(t, err)
	require.NotNil(t, first)
	assert.NotZero(t, first.ID)
	assert.Equal(t, domain.HealthCheckPending, first.CheckStatus)

	second, err := f.svc.EnsureCheckByPickupRecordID(context.Background(), healthBatchKG, healthBatchDoctor, f.date, healthBatchPickup)
	require.NoError(t, err)
	assert.Equal(t, first.ID, second.ID)

	var checks int64
	require.NoError(t, f.db.Model(&domain.MorningHealthCheck{}).Where("kindergarten_id = ?", healthBatchKG).Count(&checks).Error)
	assert.Equal(t, int64(1), checks)
	var afterPickups int64
	require.NoError(t, f.db.Model(&domain.PickupRecord{}).Where("kindergarten_id = ?", healthBatchKG).Count(&afterPickups).Error)
	assert.Equal(t, beforePickups, afterPickups)

	_, err = f.svc.EnsureCheckByPickupRecordID(context.Background(), healthBatchKG+999, healthBatchDoctor, f.date, healthBatchPickup)
	require.ErrorIs(t, err, ErrHealthCheckQueueItemNotFound)
}

func TestHealthCheckBatch_StudentWithoutPickupIsNotQueuedOrSubmitted(t *testing.T) {
	f := newHealthBatchFixture(t)
	require.NoError(t, f.db.Unscoped().Where("id = ?", healthBatchPickup+2).Delete(&domain.PickupRecord{}).Error)

	queue, err := f.svc.GetQueue(context.Background(), healthBatchKG, nil, f.date)
	require.NoError(t, err)
	assert.Len(t, queue, 2)
	for _, row := range queue {
		assert.NotEqual(t, healthBatchStudent+2, row.StudentID)
	}

	result, err := f.svc.SubmitBatch(context.Background(), healthBatchKG, healthBatchDoctor, SubmitHealthCheckBatchReq{
		Date:           f.date,
		IdempotencyKey: "batch-no-pickup",
		Items: []SubmitHealthCheckBatchItem{
			{PickupRecordID: healthBatchPickup + 2, SubmitHealthCheckReq: SubmitHealthCheckReq{OverallStatus: int8(domain.HealthOverallHealthy)}},
		},
	})
	require.NoError(t, err)
	require.Len(t, result.Results, 1)
	assert.False(t, result.Results[0].Success)
	assert.Equal(t, "HEALTH_CHECK_QUEUE_ITEM_NOT_FOUND", result.Results[0].ErrorCode)

	var pickups int64
	require.NoError(t, f.db.Model(&domain.PickupRecord{}).Where("kindergarten_id = ?", healthBatchKG).Count(&pickups).Error)
	assert.Equal(t, int64(2), pickups, "无 pickup 学生不得被伪造送入记录")
	var checks int64
	require.NoError(t, f.db.Model(&domain.MorningHealthCheck{}).Where("kindergarten_id = ?", healthBatchKG).Count(&checks).Error)
	assert.Zero(t, checks)
}

func TestHealthCheckBatch_ExceptionNotifiesParentsAndHealthyDoesNot(t *testing.T) {
	f := newHealthBatchFixture(t)
	temp := 37.6
	throat := int8(2)
	classID := healthBatchClass

	result, err := f.svc.SubmitBatch(context.Background(), healthBatchKG, healthBatchDoctor, SubmitHealthCheckBatchReq{
		Date:           f.date,
		ClassID:        &classID,
		IdempotencyKey: "batch-exception-1",
		Items: []SubmitHealthCheckBatchItem{
			{PickupRecordID: healthBatchPickup, SubmitHealthCheckReq: SubmitHealthCheckReq{
				OverallStatus: int8(domain.HealthOverallObserve), Temperature: &temp, ThroatStatus: &throat, Remark: "喉咙红肿",
			}},
			{PickupRecordID: healthBatchPickup + 1, SubmitHealthCheckReq: SubmitHealthCheckReq{OverallStatus: int8(domain.HealthOverallHealthy)}},
		},
	})
	require.NoError(t, err)
	require.Len(t, result.Results, 2)
	assert.True(t, result.Results[0].Success)
	assert.Equal(t, 1, result.Results[0].NotifiedCount)
	assert.Zero(t, result.Results[0].NotifyFailedCount)
	assert.True(t, result.Results[1].Success)
	assert.Zero(t, result.Results[1].NotifiedCount)

	var messages []domain.Message
	require.NoError(t, f.db.Where("user_id = ? AND type = ?", healthBatchParent, string(domain.MessageTypeSystem)).Find(&messages).Error)
	require.Len(t, messages, 1)
	assert.Contains(t, messages[0].Title, "需观察")
	assert.Contains(t, messages[0].Content, "喉咙红肿")
	assert.Equal(t, result.Results[0].CheckID, messages[0].ReferenceID)

	var pickup domain.PickupRecord
	require.NoError(t, f.db.Where("id = ?", healthBatchPickup).First(&pickup).Error)
	assert.False(t, pickup.IsAbnormal)
	assert.Empty(t, pickup.AbnormalReason)
}

func TestHealthCheckBatch_AllNormalOnlyCompletesPendingAndDoesNotFakePickup(t *testing.T) {
	f := newHealthBatchFixture(t)
	f.createCheck(t, healthBatchCheck, healthBatchPickup, healthBatchStudent, domain.HealthCheckCompleted, domain.HealthOverallReject)

	beforePickups := int64(0)
	require.NoError(t, f.db.Model(&domain.PickupRecord{}).Where("kindergarten_id = ?", healthBatchKG).Count(&beforePickups).Error)
	classID := healthBatchClass

	result, err := f.svc.SubmitBatch(context.Background(), healthBatchKG, healthBatchDoctor, SubmitHealthCheckBatchReq{
		Date:           f.date,
		ClassID:        &classID,
		IdempotencyKey: "batch-all-normal-1",
		Items: []SubmitHealthCheckBatchItem{
			{PickupRecordID: healthBatchPickup, SubmitHealthCheckReq: SubmitHealthCheckReq{OverallStatus: int8(domain.HealthOverallHealthy)}},
			{PickupRecordID: healthBatchPickup + 1, SubmitHealthCheckReq: SubmitHealthCheckReq{OverallStatus: int8(domain.HealthOverallHealthy)}},
		},
	})
	require.NoError(t, err)
	require.Len(t, result.Results, 2)
	assert.False(t, result.Results[0].Success, "已完成异常结论不能被全班正常覆盖")
	assert.Equal(t, "HEALTH_CHECK_ALREADY_COMPLETED", result.Results[0].ErrorCode)
	assert.True(t, result.Results[1].Success)
	assert.Equal(t, 1, result.SuccessCount)
	assert.Equal(t, 1, result.FailureCount)
	assert.Equal(t, []uint64{healthBatchPickup}, result.FailedPickupRecordIDs)

	var abnormal domain.MorningHealthCheck
	require.NoError(t, f.db.Where("id = ?", healthBatchCheck).First(&abnormal).Error)
	assert.Equal(t, domain.HealthOverallReject, abnormal.OverallStatus)

	var created domain.MorningHealthCheck
	require.NoError(t, f.db.Where("pickup_record_id = ?", healthBatchPickup+1).First(&created).Error)
	assert.Equal(t, domain.HealthCheckCompleted, created.CheckStatus)
	assert.Equal(t, domain.HealthOverallHealthy, created.OverallStatus)

	var afterPickups int64
	require.NoError(t, f.db.Model(&domain.PickupRecord{}).Where("kindergarten_id = ?", healthBatchKG).Count(&afterPickups).Error)
	assert.Equal(t, beforePickups, afterPickups, "晨检提交不得伪造或改动接送记录")
}
