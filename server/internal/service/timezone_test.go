package service

import (
	"fmt"
	"testing"
	"time"

	"kindergarten-server/internal/repository"
)

// 进程时区必须与业务时区一致：MySQL DSN 用 loc=Local，驱动按 time.Local
// 格式化/解析日期列；若两者不同源，DATE 列会整体差一天（容器里 TZ 默认 UTC）。
func TestProcessTimezoneAlignedWithBusiness(t *testing.T) {
	// 不能只比较 time.Local 与 shanghaiLoc()：LoadLocation 失败时后者会回退到
	// time.Local，两边都是 "Local"，断言会假通过。直接钉死名字。
	if got := time.Local.String(); got != "Asia/Shanghai" {
		t.Fatalf("time.Local = %q，期望 timezone.go 的 init 把它对齐到 Asia/Shanghai", got)
	}
	// 业务日期写入后必须仍是同一天：用驱动同样的换算（t.In(Local)）再取日期部分。
	day := time.Date(2026, 10, 21, 0, 0, 0, 0, shanghaiLoc())
	formatted := day.In(time.Local)
	if y, m, d := formatted.Date(); y != 2026 || m != 10 || d != 21 {
		t.Fatalf("业务日期经 time.Local 换算后变成 %v，DATE 列会少一天", formatted.Format("2006-01-02"))
	}
}

func TestShanghaiLocReusesProcessLocation(t *testing.T) {
	for worker := range 16 {
		t.Run(fmt.Sprint(worker), func(t *testing.T) {
			t.Parallel()

			if got := shanghaiLoc(); got != time.Local {
				t.Fatalf("shanghaiLoc() = %p, time.Local = %p", got, time.Local)
			}
		})
	}
}

func TestBusinessDateFormattingAtShanghaiMidnight(t *testing.T) {
	tests := []struct {
		name     string
		midnight time.Time
		previous string
		current  string
	}{
		{
			name:     "new year",
			midnight: time.Date(2026, 12, 31, 16, 0, 0, 0, time.UTC),
			previous: "2026-12-31",
			current:  "2027-01-01",
		},
		{
			name:     "historical daylight saving time",
			midnight: time.Date(1991, 6, 1, 15, 0, 0, 0, time.UTC),
			previous: "1991-06-01",
			current:  "1991-06-02",
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			item := leaveListItemFromRow(repository.LeaveListRow{
				StartDate: test.midnight.Add(-time.Nanosecond),
				EndDate:   test.midnight,
			})
			if item["start_date"] != test.previous || item["end_date"] != test.current {
				t.Fatalf("leave dates = %v, %v; want %s, %s",
					item["start_date"], item["end_date"], test.previous, test.current)
			}
		})
	}
}

func BenchmarkShanghaiDatePairs100(b *testing.B) {
	start := time.Date(2026, 12, 31, 16, 0, 0, 0, time.UTC)
	end := start.AddDate(0, 0, 7)
	b.ReportAllocs()
	for b.Loop() {
		for range 100 {
			formatDateOnly(start)
			formatDateOnly(end)
		}
	}
}

func BenchmarkLeaveListItemFromRow100(b *testing.B) {
	start := time.Date(2026, 12, 31, 16, 0, 0, 0, time.UTC)
	row := repository.LeaveListRow{
		ID:            1,
		StudentID:     2,
		StudentName:   "测试幼儿",
		ClassName:     "测试班级",
		ApplicantNick: "测试监护人",
		ApplicantRel:  "家长",
		Reason:        "事假",
		StartDate:     start,
		EndDate:       start.AddDate(0, 0, 7),
		Days:          8,
		CreatedAt:     start.AddDate(0, 0, -1),
	}
	b.ReportAllocs()
	for b.Loop() {
		for range 100 {
			leaveListItemFromRow(row)
		}
	}
}
