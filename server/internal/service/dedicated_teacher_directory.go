package service

import (
	"context"
	"strings"

	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
)

// 同一监护人可能关联多名幼儿。按当前班级、幼儿和操作者一起取名，
// 防止手足的有效关系为已解除关系的请假或打卡补出新资料。
type guardianKey struct{ student, user uint64 }
type guardianNames map[guardianKey]string

func (names guardianNames) loadLocal(ctx context.Context, db *gorm.DB, tc *TeacherPortalContext) error {
	m, ok := sessionFrom(ctx)
	if !ok || m.app.KindergartenID != tc.KindergartenID || m.uid != tc.UserID {
		return ErrTeacherForbidden
	}
	q, err := dedicatedDisplayQuery(ctx, db, tc.KindergartenID, domain.ClientRoleParent)
	if err != nil {
		return err
	}
	keys := make([][]any, 0, len(names))
	for k := range names {
		keys = append(keys, []any{k.student, k.user})
	}
	var rows []struct {
		StudentID, UserID uint64
		Nickname          string
	}
	if err := q.Select("sp.student_id, dp.user_id, MAX(dp.nickname) AS nickname").
		Joins("JOIN student_parents sp ON sp.user_id=dp.user_id AND sp.deleted_at IS NULL").
		Joins("JOIN students st ON st.id=sp.student_id AND st.kindergarten_id=dp.kindergarten_id AND st.status=1 AND st.deleted_at IS NULL").
		Joins("JOIN classes cl ON cl.id=st.class_id AND cl.kindergarten_id=dp.kindergarten_id AND cl.status=1 AND cl.deleted_at IS NULL").
		Where("cl.id=? AND (sp.student_id, dp.user_id) IN ?", tc.ClassID, keys).
		Group("sp.student_id, dp.user_id").Having("COUNT(*) = 1").Scan(&rows).Error; err != nil {
		return ErrAuthStorageUnavailable
	}
	for _, r := range rows {
		names[guardianKey{r.StudentID, r.UserID}] = strings.TrimSpace(r.Nickname)
	}
	return nil
}

// Leaves are read in four places, including the text of the teacher inbox.
// Replace the display field before any of those projections build strings.
func (s *TeacherPortalService) scopeLeaveApplicants(ctx context.Context, tc *TeacherPortalContext, rows []domain.LeaveRequest) error {
	if _, dedicated := sessionFrom(ctx); !dedicated || len(rows) == 0 {
		return nil
	}
	names := make(guardianNames, len(rows))
	for _, row := range rows {
		names[guardianKey{row.StudentID, row.ApplicantID}] = ""
	}
	if err := names.loadLocal(ctx, s.db, tc); err != nil {
		return err
	}
	for i := range rows {
		row := &rows[i]
		row.Applicant = nil
		if name := names[guardianKey{row.StudentID, row.ApplicantID}]; name != "" {
			row.Applicant = &domain.User{BaseModel: domain.BaseModel{ID: row.ApplicantID}, Nickname: name}
		}
	}
	return nil
}

func (s *TeacherPortalService) teacherCommentAuthors(ctx context.Context, log *domain.GrowthDailyLog, rows []domain.GrowthComment, ids []uint64) (map[uint64]commentAuthor, error) {
	if len(ids) == 0 {
		return nil, nil
	}
	teachers, err := s.growthClassTeachers(ctx, log.KindergartenID, log.ClassID, ids)
	if err != nil {
		return nil, err
	}
	return dedicatedCommentAuthors(ctx, s.db, log, rows, ids, teachers)
}

func (s *TeacherPortalService) growthClassTeachers(ctx context.Context, kg, class uint64, ids []uint64) (map[uint64]memberDisplay, error) {
	// The viewer is limited to this class. The author must
	// still teach it too, even if they hold a valid post elsewhere in the garden.
	q, err := dedicatedDisplayQuery(ctx, s.db, kg, domain.ClientRoleTeacher)
	if err != nil {
		return nil, err
	}
	q = q.Joins("JOIN classes cl ON cl.id=? AND cl.kindergarten_id=dp.kindergarten_id AND cl.status=1 AND cl.deleted_at IS NULL", class).
		Joins("JOIN class_teachers ct ON ct.class_id=cl.id AND ct.user_id=dp.user_id AND ct.status=1 AND ct.deleted_at IS NULL")
	return readMemberDisplays(q, ids)
}
