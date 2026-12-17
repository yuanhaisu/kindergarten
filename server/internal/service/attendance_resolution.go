package service

import (
	"context"
	"errors"
	"strings"
	"unicode/utf8"

	"kindergarten-server/internal/repository"
)

type ResolveConflictRequest struct {
	AttendanceID uint64 `json:"attendance_id"`
	StudentID    uint64 `json:"student_id"`
	Date         string `json:"date"`
	Decision     string `json:"decision"`
	Reason       string `json:"reason"`
}

var ErrInvalidResolution = errors.New("invalid attendance resolution")

func (s *AttendanceService) ResolveConflict(ctx context.Context, kg, uid uint64, req ResolveConflictRequest) error {
	day, err := parseAdminDate(req.Date)
	reason := strings.TrimSpace(req.Reason)
	if err != nil || strings.TrimSpace(req.Date) == "" || kg == 0 || uid == 0 || req.AttendanceID == 0 || req.StudentID == 0 || (req.Decision != "present" && req.Decision != "leave") || reason == "" || utf8.RuneCountInString(reason) > 300 {
		return ErrInvalidResolution
	}
	return s.att.ResolveConflict(ctx, repository.AttendanceResolution{KindergartenID: kg, ReviewerID: uid, Day: day, AttendanceID: req.AttendanceID, StudentID: req.StudentID, Decision: req.Decision, Reason: reason})
}
