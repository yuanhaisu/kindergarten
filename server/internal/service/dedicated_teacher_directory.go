package service

import (
	"context"

	"kindergarten-server/internal/domain"
)

// Leaves are read in four places, including the text of the teacher inbox.
// Replace the display field before any of those projections build strings.
func (s *TeacherPortalService) scopeLeaveApplicants(ctx context.Context, tc *TeacherPortalContext, rows []domain.LeaveRequest) error {
	if _, dedicated := sessionFrom(ctx); !dedicated || len(rows) == 0 {
		return nil
	}
	ids := make([]uint64, len(rows))
	for i := range rows {
		ids[i] = rows[i].ApplicantID
	}
	profiles, err := loadDedicatedMemberDisplays(ctx, s.db, tc.KindergartenID, domain.ClientRoleParent, ids)
	if err != nil {
		return err
	}
	for i := range rows {
		row := &rows[i]
		row.Applicant = nil
		if p := profiles[row.ApplicantID]; p.Name != "" {
			row.Applicant = &domain.User{BaseModel: domain.BaseModel{ID: row.ApplicantID}, Nickname: p.Name}
		}
	}
	return nil
}

// Comments can be written by staff or family. A duplicate role must not
// select one of two profiles by query order. Preserve the business record
// even when the author no longer has a displayable profile.
func (s *TeacherPortalService) scopeGrowthComments(ctx context.Context, tc *TeacherPortalContext, rows []domain.GrowthComment, ids []uint64) error {
	teachers, err := loadDedicatedMemberDisplays(ctx, s.db, tc.KindergartenID, domain.ClientRoleTeacher, ids)
	if err != nil {
		return err
	}
	parents, err := loadDedicatedMemberDisplays(ctx, s.db, tc.KindergartenID, domain.ClientRoleParent, ids)
	if err != nil {
		return err
	}
	for i := range rows {
		row := &rows[i]
		if row.User == nil {
			continue
		}
		display, teacher := teachers[row.UserID]
		family, parent := parents[row.UserID]
		if parent && !teacher {
			display = family
		}
		if parent == teacher {
			display = memberDisplay{}
		}
		row.User = &domain.User{BaseModel: domain.BaseModel{ID: row.UserID}, Nickname: display.Name, Avatar: display.Avatar}
	}
	return nil
}
