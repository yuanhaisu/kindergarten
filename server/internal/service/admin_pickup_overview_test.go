package service

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
)

func TestAdminPickupOverview_CalendarDateAndClassScope(t *testing.T) {
	first := newPickupFixture(t, "00:00", testPickupClass)
	second := newPickupFixture(t, "00:00", testPickupClass2)
	ctx := context.Background()
	const day = "2025-01-01"
	for _, record := range []struct {
		studentID uint64
		classID   uint64
		date      string
		at        string
		direction domain.PickupType
		abnormal  bool
		deletedAt any
	}{
		{first.studentID, first.classID, day, "2024-12-31 16:00:00", domain.PickupTypeDropOff, false, nil},
		{first.studentID, first.classID, day, "2024-12-31 16:01:00", domain.PickupTypeDropOff, true, nil},
		{first.studentID, second.classID, day, "2025-01-01 15:59:59", domain.PickupTypePickUp, true, nil},
		{second.studentID, second.classID, day, "2025-01-01 01:00:00", domain.PickupTypeDropOff, false, nil},
		{second.studentID, second.classID, "2024-12-31", "2024-12-31 15:59:59", domain.PickupTypePickUp, true, nil},
		{second.studentID, second.classID, "2025-01-02", "2025-01-01 16:00:00", domain.PickupTypePickUp, true, nil},
		{second.studentID, second.classID, day, "2025-01-01 09:00:00", domain.PickupTypePickUp, true, "2025-01-01 09:01:00"},
	} {
		require.NoError(t, first.svc.db.WithContext(ctx).Exec(`
INSERT INTO pickup_records
  (kindergarten_id, class_id, student_id, date, recorded_at, type, method, is_abnormal, deleted_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			testPickupKG, record.classID, record.studentID, record.date, record.at, record.direction,
			domain.PickupMethodManual, record.abnormal, record.deletedAt).Error)
	}

	overview, err := newAdminPickupService(first).GetPickupOverview(ctx, testPickupKG, day)
	require.NoError(t, err)
	assert.Equal(t, day, overview["date"])
	assert.Equal(t, int64(2), overview["total_students"])
	assert.Equal(t, int64(2), overview["arrived"])
	assert.Equal(t, int64(1), overview["picked_up"])
	assert.Equal(t, int64(1), overview["not_picked_up"])
	assert.Equal(t, int64(2), overview["abnormal_count"])

	byClass, ok := overview["by_class"].([]map[string]interface{})
	require.True(t, ok)
	require.Len(t, byClass, 2)
	assert.Equal(t, second.classID, byClass[0]["class_id"])
	assert.Equal(t, int64(1), byClass[0]["arrived"])
	assert.Equal(t, int64(1), byClass[0]["picked_up"])
	assert.Equal(t, int64(1), byClass[0]["not_picked_up"])
	assert.Equal(t, first.classID, byClass[1]["class_id"])
	assert.Equal(t, int64(1), byClass[1]["arrived"])
	assert.Equal(t, int64(0), byClass[1]["picked_up"])
	assert.Equal(t, int64(1), byClass[1]["not_picked_up"])
}
