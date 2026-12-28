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

func (s *TeacherPortalService) teacherCommentAuthors(ctx context.Context, log *domain.GrowthDailyLog, rows []domain.GrowthComment, ids []uint64) (map[uint64]commentAuthor, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	// growthLogRow already limits the viewer to this class. The author must
	// still teach it too, even if they hold a valid post elsewhere in the garden.
	q, err := dedicatedDisplayQuery(ctx, s.db, log.KindergartenID, domain.ClientRoleTeacher)
	if err != nil {
		return nil, err
	}
	q = q.Joins("JOIN classes cl ON cl.id=? AND cl.kindergarten_id=dp.kindergarten_id AND cl.status=1 AND cl.deleted_at IS NULL", log.ClassID).
		Joins("JOIN class_teachers ct ON ct.class_id=cl.id AND ct.user_id=dp.user_id AND ct.status=1 AND ct.deleted_at IS NULL")
	teachers, err := readMemberDisplays(q, ids)
	if err != nil {
		return nil, err
	}
	return dedicatedCommentAuthors(ctx, s.db, log, rows, ids, teachers)
}
