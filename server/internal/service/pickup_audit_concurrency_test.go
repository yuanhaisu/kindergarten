package service

import (
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

// TC-NEW-PKU-216 审核读取待审核快照后，家长实质编辑并提交时，旧审核不得批准新资料。
func TestTeacherAuditPickupAuth_ConcurrentEditDoesNotApproveNewSnapshot(t *testing.T) {
	f := newPickupFixture(t, "00:00", testPickupClass)
	authID := f.makeAuthorization(t, "奶奶（张三）", 0, 1, nil)
	var original domain.PickupAuthorization
	require.NoError(t, f.svc.db.Where("id = ?", authID).First(&original).Error)

	readDone := make(chan struct{})
	releaseRead := make(chan struct{})
	var once sync.Once
	var releaseOnce sync.Once
	release := func() { releaseOnce.Do(func() { close(releaseRead) }) }
	const callbackName = "test:pause_teacher_auth_read"
	require.NoError(t, f.svc.db.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
		if tx.Statement.Table == "pickup_authorizations" {
			once.Do(func() {
				close(readDone)
				<-releaseRead
			})
		}
	}))
	t.Cleanup(func() {
		release()
		_ = f.svc.db.Callback().Query().Remove(callbackName)
	})

	done := make(chan error, 1)
	go func() {
		_, err := f.svc.AuditPickupAuth(ctx(), f.tc, authID, true, "")
		done <- err
	}()

	<-readDone
	require.NoError(t, f.svc.db.Model(&domain.PickupAuthorization{}).Where("id = ?", authID).Updates(map[string]interface{}{
		"name":          "奶奶（李四）",
		"review_status": int8(domain.PickupReviewPending),
		"updated_at":    original.UpdatedAt,
	}).Error)
	release()

	assert.ErrorIs(t, <-done, ErrTeacherPickupAuthNotPending, "教师旧审核不得批准读取后发生的新实质编辑")
	var saved domain.PickupAuthorization
	require.NoError(t, f.svc.db.Where("id = ?", authID).First(&saved).Error)
	assert.Equal(t, int8(domain.PickupReviewPending), saved.ReviewStatus)
}

func TestAuditPickupAuthorization_CaseOnlyChangeDoesNotApproveNewSnapshot(t *testing.T) {
	f := newPickupFixture(t, "00:00", testPickupClass)
	authID := f.makeAuthorization(t, "Alice", 0, 1, nil)
	var original domain.PickupAuthorization
	require.NoError(t, f.svc.db.Where("id = ?", authID).First(&original).Error)
	pickupSvc := NewPickupService(
		f.svc.db,
		repository.NewPickupRepo(f.svc.db),
		nil,
		nil,
		repository.NewOperationLogRepo(f.svc.db),
		nil,
	)

	readDone := make(chan struct{})
	releaseRead := make(chan struct{})
	var once sync.Once
	var releaseOnce sync.Once
	release := func() { releaseOnce.Do(func() { close(releaseRead) }) }
	const callbackName = "test:pause_case_auth_read"
	require.NoError(t, f.svc.db.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
		if tx.Statement.Table == "pickup_authorizations" {
			once.Do(func() {
				close(readDone)
				<-releaseRead
			})
		}
	}))
	t.Cleanup(func() {
		release()
		_ = f.svc.db.Callback().Query().Remove(callbackName)
	})

	done := make(chan error, 1)
	go func() {
		_, err := pickupSvc.AuditPickupAuthorization(ctx(), testPickupKG, testPickupOperatorID, authID, AuditPickupAuthReq{Action: "approve"}, "", "")
		done <- err
	}()

	<-readDone
	require.NoError(t, f.svc.db.Model(&domain.PickupAuthorization{}).Where("id = ?", authID).Updates(map[string]interface{}{
		"name":          "alice",
		"review_status": int8(domain.PickupReviewPending),
		"updated_at":    original.UpdatedAt,
	}).Error)
	release()

	assert.ErrorIs(t, <-done, errPickupAuthNotPending, "大小写变化也必须视为新快照")
	var saved domain.PickupAuthorization
	require.NoError(t, f.svc.db.Where("id = ?", authID).First(&saved).Error)
	assert.Equal(t, "alice", saved.Name)
	assert.Equal(t, int8(domain.PickupReviewPending), saved.ReviewStatus)
}

func TestAuditPickupAuthorization_AllowsNullOptionalFields(t *testing.T) {
	f := newPickupFixture(t, "00:00", testPickupClass)
	authID := f.makeAuthorization(t, "奶奶（张三）", 0, 1, nil)
	require.NoError(t, f.svc.db.Model(&domain.PickupAuthorization{}).Where("id = ?", authID).Updates(map[string]interface{}{
		"avatar":  nil,
		"id_card": nil,
	}).Error)
	pickupSvc := NewPickupService(
		f.svc.db,
		repository.NewPickupRepo(f.svc.db),
		nil,
		nil,
		repository.NewOperationLogRepo(f.svc.db),
		nil,
	)

	_, err := pickupSvc.AuditPickupAuthorization(ctx(), testPickupKG, testPickupOperatorID, authID, AuditPickupAuthReq{Action: "approve"}, "", "")
	require.NoError(t, err, "可空 avatar/id_card 为 NULL 的历史行也必须可审核")
	var saved domain.PickupAuthorization
	require.NoError(t, f.svc.db.Where("id = ?", authID).First(&saved).Error)
	assert.Equal(t, int8(domain.PickupReviewApproved), saved.ReviewStatus)
}

func TestAuditPickupAuthorization_ConcurrentEditDoesNotApproveNewSnapshot(t *testing.T) {
	f := newPickupFixture(t, "00:00", testPickupClass)
	authID := f.makeAuthorization(t, "奶奶（张三）", 0, 1, nil)
	var original domain.PickupAuthorization
	require.NoError(t, f.svc.db.Where("id = ?", authID).First(&original).Error)
	pickupSvc := NewPickupService(
		f.svc.db,
		repository.NewPickupRepo(f.svc.db),
		nil,
		nil,
		repository.NewOperationLogRepo(f.svc.db),
		nil,
	)

	readDone := make(chan struct{})
	releaseRead := make(chan struct{})
	var once sync.Once
	var releaseOnce sync.Once
	release := func() { releaseOnce.Do(func() { close(releaseRead) }) }
	const callbackName = "test:pause_pickup_auth_read"
	require.NoError(t, f.svc.db.Callback().Query().After("gorm:query").Register(callbackName, func(tx *gorm.DB) {
		if tx.Statement.Table == "pickup_authorizations" {
			once.Do(func() {
				close(readDone)
				<-releaseRead
			})
		}
	}))
	t.Cleanup(func() {
		release()
		_ = f.svc.db.Callback().Query().Remove(callbackName)
	})

	done := make(chan error, 1)
	go func() {
		_, err := pickupSvc.AuditPickupAuthorization(ctx(), testPickupKG, testPickupOperatorID, authID, AuditPickupAuthReq{Action: "approve"}, "", "")
		done <- err
	}()

	<-readDone
	require.NoError(t, f.svc.db.Model(&domain.PickupAuthorization{}).Where("id = ?", authID).Updates(map[string]interface{}{
		"name":          "奶奶（李四）",
		"review_status": int8(domain.PickupReviewPending),
		"updated_at":    original.UpdatedAt,
	}).Error)
	release()

	assert.ErrorIs(t, <-done, errPickupAuthNotPending, "旧审核不得批准读取后发生的新实质编辑")
	var saved domain.PickupAuthorization
	require.NoError(t, f.svc.db.Where("id = ?", authID).First(&saved).Error)
	assert.Equal(t, "奶奶（李四）", saved.Name)
	assert.Equal(t, int8(domain.PickupReviewPending), saved.ReviewStatus)
}
