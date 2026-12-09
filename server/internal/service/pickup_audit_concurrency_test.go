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
	require.NoError(t, f.svc.db.Callback().Query().After("gorm:query").Register("test:pause_pickup_auth_read", func(tx *gorm.DB) {
		if tx.Statement.Table == "pickup_authorizations" {
			once.Do(func() {
				close(readDone)
				<-releaseRead
			})
		}
	}))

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
	close(releaseRead)

	assert.ErrorIs(t, <-done, errPickupAuthNotPending, "旧审核不得批准读取后发生的新实质编辑")
	var saved domain.PickupAuthorization
	require.NoError(t, f.svc.db.Where("id = ?", authID).First(&saved).Error)
	assert.Equal(t, "奶奶（李四）", saved.Name)
	assert.Equal(t, int8(domain.PickupReviewPending), saved.ReviewStatus)
}
