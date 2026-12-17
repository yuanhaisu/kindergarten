package service

import (
	"context"
	"time"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

type LeaveReasonCount struct {
	Name  string `json:"name"`
	Value int64  `json:"value"`
}

type LeaveDistribution struct {
	Total   int64              `json:"total"`
	Reasons []LeaveReasonCount `json:"reasons"`
}

func leaveWindow(now time.Time, days int) (time.Time, time.Time) {
	_, end := dayRange(shanghaiLoc(), now)
	return end.AddDate(0, 0, -days), end
}

func leaveDistribution(rows []repository.LeaveTypeCount) LeaveDistribution {
	counts := map[string]int64{}
	for _, row := range rows {
		name := "其他"
		switch row.LeaveType {
		case domain.LeaveTypeSick:
			name = "病假"
		case domain.LeaveTypePersonal:
			name = "事假"
		}
		counts[name] += row.Total
	}
	out := LeaveDistribution{Reasons: []LeaveReasonCount{}}
	for _, name := range []string{"病假", "事假", "其他"} {
		if n := counts[name]; n > 0 {
			out.Reasons = append(out.Reasons, LeaveReasonCount{Name: name, Value: n})
			out.Total += n
		}
	}
	return out
}

func (s *DashboardService) LeaveReasons(ctx context.Context, kg uint64, days int) (LeaveDistribution, error) {
	start, end := leaveWindow(time.Now(), days)
	rows, err := s.dash.ApprovedLeaveTypes(ctx, kg, start, end)
	if err != nil {
		return LeaveDistribution{}, err
	}
	return leaveDistribution(rows), nil
}

func monthlyReadRate(totals repository.NoticeReadTotals) *string {
	if totals.TargetTotal == 0 {
		return nil
	}
	rate := pct1(totals.ReadTotal, totals.TargetTotal)
	return &rate
}

func (s *DashboardService) NoticeReadRate(ctx context.Context, kg uint64) (*string, error) {
	start, end := monthRange(shanghaiLoc(), time.Now())
	totals, err := s.dash.PublishedNoticeReads(ctx, kg, start, end)
	if err != nil {
		return nil, err
	}
	return monthlyReadRate(totals), nil
}
