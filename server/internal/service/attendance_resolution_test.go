package service

import (
	"context"
	"strings"
	"testing"
)

func TestResolutionRequiresReasonAndDay(t *testing.T) {
	valid := ResolveConflictRequest{AttendanceID: 2, StudentID: 1, Date: "2026-12-15", Decision: "present", Reason: "核对原始登记"}
	for _, mutate := range []func(*ResolveConflictRequest){
		func(r *ResolveConflictRequest) { r.Reason = "  " },
		func(r *ResolveConflictRequest) { r.Reason = strings.Repeat("字", 301) },
		func(r *ResolveConflictRequest) { r.Date = "" },
		func(r *ResolveConflictRequest) { r.Decision = "absent" },
	} {
		req := valid
		mutate(&req)
		if (&AttendanceService{}).ResolveConflict(context.Background(), 1, 2, req) != ErrInvalidResolution {
			t.Fatal(req)
		}
	}
}
