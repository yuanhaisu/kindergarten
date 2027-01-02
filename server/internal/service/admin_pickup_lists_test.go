package service

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"
	"kindergarten-server/internal/domain"
	"kindergarten-server/pkg/pagination"
)

func TestAdminPickupLists_CalendarDateAndPagination(t *testing.T) {
	first := newPickupFixture(t, "00:00", testPickupClass)
	second := newPickupFixture(t, "00:00", testPickupClass2)
	ctx := context.Background()
	const day = "2025-01-01"
	for _, record := range []struct {
		fixture   *pickupFixture
		date      string
		at        string
		name      string
		abnormal  bool
		deletedAt any
	}{
		{first, "2024-12-31", "2024-12-31 15:59:59", "previous", true, nil},
		{first, day, "2024-12-31 16:00:00", "first", true, nil},
		{first, day, "2024-12-31 16:00:00", "second", true, nil},
		{second, day, "2025-01-01 15:59:59", "other class", false, nil},
		{second, "2025-01-02", "2025-01-01 16:00:00", "next", true, nil},
		{first, day, "2025-01-01 08:00:00", "deleted", true, "2025-01-01 08:01:00"},
	} {
		require.NoError(t, first.svc.db.WithContext(ctx).Exec(`
INSERT INTO pickup_records
  (kindergarten_id, class_id, student_id, date, recorded_at, pickup_name, type, method, is_abnormal, deleted_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			testPickupKG, record.fixture.classID, record.fixture.studentID, record.date, record.at, record.name,
			domain.PickupTypePickUp, domain.PickupMethodManual, record.abnormal, record.deletedAt).Error)
	}

	svc := newAdminPickupService(first)
	names := func(rows []map[string]interface{}) []string {
		out := make([]string, 0, len(rows))
		for _, row := range rows {
			out = append(out, row["pickup_name"].(string))
		}
		return out
	}
	all, total, _, _, err := svc.ListPickupRecords(ctx, testPickupKG, pagination.Query{}, nil, day, nil)
	require.NoError(t, err)
	require.Equal(t, int64(3), total)
	require.Equal(t, []string{"other class", "second", "first"}, names(all))

	abnormal := true
	filtered, total, page, size, err := svc.ListPickupRecords(ctx, testPickupKG,
		pagination.Query{Page: 2, PageSize: 1}, &first.classID, day, &abnormal)
	require.NoError(t, err)
	require.Equal(t, int64(2), total)
	require.Equal(t, 2, page)
	require.Equal(t, 1, size)
	require.Equal(t, []string{"first"}, names(filtered))

	daily, total, _, _, err := svc.ListPickupAbnormal(ctx, testPickupKG, pagination.Query{}, day)
	require.NoError(t, err)
	require.Equal(t, int64(2), total)
	require.Equal(t, []string{"second", "first"}, names(daily))

	history, total, _, _, err := svc.ListPickupAbnormal(ctx, testPickupKG, pagination.Query{}, "")
	require.NoError(t, err)
	require.Equal(t, int64(4), total)
	require.Equal(t, []string{"next", "second", "first", "previous"}, names(history))

	otherGarden, total, _, _, err := svc.ListPickupAbnormal(ctx, testPickupKG+1, pagination.Query{}, day)
	require.NoError(t, err)
	require.Zero(t, total)
	require.Empty(t, otherGarden)
}
