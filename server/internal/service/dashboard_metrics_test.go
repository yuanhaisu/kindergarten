package service

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/repository"
)

func TestDashboardMetrics(t *testing.T) {
	now := time.Date(2026, 12, 31, 16, 30, 0, 0, time.UTC)
	start, end := leaveWindow(now, 30)
	require.Equal(t, "2026-12-03", start.Format("2006-01-02"))
	require.Equal(t, "2027-01-02", end.Format("2006-01-02"))
	result := leaveDistribution([]repository.LeaveTypeCount{{LeaveType: "sick", Total: 2}, {LeaveType: "personal", Total: 1}, {LeaveType: "unknown", Total: 3}, {LeaveType: "other", Total: 1}})
	require.EqualValues(t, 7, result.Total)
	require.Len(t, result.Reasons, 3)
	require.Equal(t, "其他", result.Reasons[2].Name)
	require.EqualValues(t, 4, result.Reasons[2].Value)
	require.Empty(t, leaveDistribution(nil).Reasons)
	require.Nil(t, monthlyReadRate(repository.NoticeReadTotals{}))
	require.Equal(t, "0.0%", *monthlyReadRate(repository.NoticeReadTotals{TargetTotal: 3}))
	require.Equal(t, "33.3%", *monthlyReadRate(repository.NoticeReadTotals{ReadTotal: 1, TargetTotal: 3}))
}
