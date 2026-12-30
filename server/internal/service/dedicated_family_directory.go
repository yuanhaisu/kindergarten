package service

import (
	"context"

	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
)

// Shared portals still preload their legacy users. Dedicated requests resolve
// display fields separately, from the authorized assignment only.
func preloadSharedUsers(ctx context.Context, q *gorm.DB, names ...string) *gorm.DB {
	if _, dedicated := sessionFrom(ctx); !dedicated {
		for _, name := range names {
			q = q.Preload(name)
		}
	}
	return q
}

func familyDisplayScope(ctx context.Context, pc *ParentPortalContext) bool {
	m, ok := sessionFrom(ctx)
	return ok && !m.retryOnly && !m.proof.AlbumReadOnly && m.proof.Role == domain.ClientRoleParent &&
		m.proof.ContactID != 0 && m.uid == pc.UserID && m.app.KindergartenID == pc.KindergartenID &&
		pc.CurrentStudent != nil && pc.CurrentStudent.KindergartenID == pc.KindergartenID && pc.CurrentStudent.Status == 1
}

// A household is scoped to this child. The users join only filters deleted
// accounts. Dedicated contact fields come from the local roster and profile.
func (s *ParentPortalService) studentProfileParents(ctx context.Context, pc *ParentPortalContext) ([]domain.StudentParent, error) {
	if _, dedicated := sessionFrom(ctx); !dedicated {
		return s.students.ListParentsWithUser(ctx, pc.CurrentStudent.ID)
	}
	if !familyDisplayScope(ctx, pc) {
		return nil, ErrParentForbidden
	}
	var links []domain.StudentParent
	err := s.db.WithContext(ctx).Table("student_parents sp").Select("sp.*").
		Joins("JOIN users u ON u.id=sp.user_id AND u.deleted_at IS NULL").
		Joins("JOIN students st ON st.id=sp.student_id AND st.status=1 AND st.deleted_at IS NULL").
		Joins("JOIN classes c ON c.id=st.class_id AND c.kindergarten_id=st.kindergarten_id AND c.status=1 AND c.deleted_at IS NULL").
		Joins("JOIN student_parents viewer ON viewer.student_id=st.id AND viewer.user_id=? AND viewer.deleted_at IS NULL", pc.UserID).
		Where("st.id=? AND st.kindergarten_id=? AND st.class_id=? AND sp.deleted_at IS NULL", pc.CurrentStudent.ID, pc.KindergartenID, pc.CurrentStudent.ClassID).
		Order("sp.is_primary DESC,sp.id").Scan(&links).Error
	return links, err
}

// A teacher identity in the same garden is not sufficient. Check the active
// assignment against the selected child's current class before resolving names.
func familyTeacherQuery(ctx context.Context, db *gorm.DB, pc *ParentPortalContext, ids []uint64) *gorm.DB {
	return db.WithContext(ctx).Table("class_teachers ct").
		Joins("JOIN classes c ON c.id=ct.class_id AND c.kindergarten_id=? AND c.status=1 AND c.deleted_at IS NULL", pc.KindergartenID).
		Joins("JOIN students st ON st.class_id=c.id AND st.kindergarten_id=c.kindergarten_id AND st.status=1 AND st.deleted_at IS NULL").
		Joins("JOIN student_parents sp ON sp.student_id=st.id AND sp.user_id=? AND sp.deleted_at IS NULL", pc.UserID).
		Where("st.id=? AND c.id=? AND ct.status=1 AND ct.deleted_at IS NULL AND ct.user_id IN ?", pc.CurrentStudent.ID, pc.CurrentStudent.ClassID, ids)
}

func familyTeachers(ctx context.Context, db *gorm.DB, pc *ParentPortalContext, ids []uint64) (map[uint64]memberDisplay, error) {
	if !familyDisplayScope(ctx, pc) || len(ids) == 0 {
		return nil, nil
	}
	var assigned []uint64
	if err := familyTeacherQuery(ctx, db, pc, ids).Pluck("ct.user_id", &assigned).Error; err != nil {
		return nil, err
	}
	return loadDedicatedMemberDisplays(ctx, db, pc.KindergartenID, domain.ClientRoleTeacher, assigned)
}

// Keep only the fields read by the existing response builders. Never attach
// the assignment coordinates or any other account data to a business object.
func familyDisplayUser(id uint64, d memberDisplay) *domain.User {
	u := &domain.User{Nickname: d.Name, Avatar: d.Avatar}
	u.ID = id
	return u
}

func familyGrowthCreators(ctx context.Context, db *gorm.DB, pc *ParentPortalContext, rows []domain.GrowthDailyLog) error {
	if _, dedicated := sessionFrom(ctx); !dedicated {
		return nil
	}
	ids := make([]uint64, 0, len(rows))
	for _, r := range rows {
		ids = append(ids, r.CreatorID)
	}
	teachers, err := familyTeachers(ctx, db, pc, ids)
	if err != nil {
		return err
	}
	for i := range rows {
		r := &rows[i]
		var display memberDisplay
		if pc.CurrentStudent != nil && r.KindergartenID == pc.KindergartenID && r.ClassID == pc.CurrentStudent.ClassID {
			display = teachers[r.CreatorID]
		}
		r.Creator = familyDisplayUser(r.CreatorID, display)
	}
	return nil
}

func familyLeavePeople(ctx context.Context, db *gorm.DB, pc *ParentPortalContext, rows []domain.LeaveRequest) error {
	if !familyDisplayScope(ctx, pc) || len(rows) == 0 {
		return nil
	}
	applicants, err := loadDedicatedMemberDisplays(ctx, db, pc.KindergartenID, domain.ClientRoleParent, []uint64{pc.UserID})
	if err != nil {
		return err
	}
	var reviewers []uint64
	for _, r := range rows {
		if r.ReviewerID != nil {
			reviewers = append(reviewers, *r.ReviewerID)
		}
	}
	teachers, err := familyTeachers(ctx, db, pc, reviewers)
	if err != nil {
		return err
	}
	for i := range rows {
		r := &rows[i]
		if r.KindergartenID != pc.KindergartenID || r.StudentID != pc.CurrentStudent.ID || r.ApplicantID != pc.UserID {
			continue
		}
		r.Applicant = familyDisplayUser(pc.UserID, applicants[pc.UserID])
		if r.ReviewerID != nil && r.ClassID == pc.CurrentStudent.ClassID {
			r.Reviewer = familyDisplayUser(*r.ReviewerID, teachers[*r.ReviewerID])
		}
	}
	return nil
}

// Notices may target several classes. Do not project an assignment that
// belongs to another recipient class or the obsolete notices.class_id.
func familyNoticeAuthors(ctx context.Context, db *gorm.DB, pc *ParentPortalContext, notices, ids []uint64) (map[uint64]domain.User, []repository.NoticeCreatorClass, error) {
	if !familyDisplayScope(ctx, pc) || len(ids) == 0 {
		return nil, nil, nil
	}
	var classes []repository.NoticeCreatorClass
	err := familyTeacherQuery(ctx, db, pc, ids).
		Joins("JOIN notice_targets nt ON nt.class_id=c.id AND nt.kindergarten_id=c.kindergarten_id AND nt.deleted_at IS NULL").
		Joins("JOIN notices n ON n.id=nt.notice_id AND n.kindergarten_id=nt.kindergarten_id AND n.creator_id=ct.user_id AND n.deleted_at IS NULL").
		Select("nt.notice_id,ct.user_id,c.name AS class_name,ct.title").
		Where("nt.notice_id IN ?", notices).Scan(&classes).Error
	if err != nil {
		return nil, nil, err
	}
	assigned := make([]uint64, 0, len(classes))
	for _, c := range classes {
		assigned = append(assigned, c.UserID)
	}
	profiles, err := loadDedicatedMemberDisplays(ctx, db, pc.KindergartenID, domain.ClientRoleTeacher, assigned)
	if err != nil {
		return nil, nil, err
	}
	users := make(map[uint64]domain.User, len(profiles))
	for id, d := range profiles {
		users[id] = *familyDisplayUser(id, d)
	}
	return users, classes, nil
}

func familyCommentAuthors(ctx context.Context, db *gorm.DB, pc *ParentPortalContext, log *domain.GrowthDailyLog, rows []domain.GrowthComment, ids []uint64) (map[uint64]commentAuthor, error) {
	if !familyDisplayScope(ctx, pc) || log.KindergartenID != pc.KindergartenID || log.ClassID != pc.CurrentStudent.ClassID || len(ids) == 0 {
		return nil, nil
	}
	teachers, err := familyTeachers(ctx, db, pc, ids)
	if err != nil {
		return nil, err
	}
	return dedicatedCommentAuthors(ctx, db, log, rows, ids, teachers)
}

// Both portals retain the thread but display a family author only through
// a current child in this log's audience. Reply depth does not imply a role.
func dedicatedCommentAuthors(ctx context.Context, db *gorm.DB, log *domain.GrowthDailyLog, rows []domain.GrowthComment, ids []uint64, teachers map[uint64]memberDisplay) (map[uint64]commentAuthor, error) {
	var links []struct {
		UserID                uint64
		Relation, StudentName string
	}
	q := db.WithContext(ctx).Table("student_parents sp").
		Select("sp.user_id,sp.relation,st.name AS student_name").
		Joins("JOIN students st ON st.id=sp.student_id AND st.status=1 AND st.deleted_at IS NULL").
		Joins("JOIN classes c ON c.id=st.class_id AND c.kindergarten_id=st.kindergarten_id AND c.status=1 AND c.deleted_at IS NULL").
		Where("st.kindergarten_id=? AND st.class_id=? AND sp.user_id IN ? AND sp.deleted_at IS NULL", log.KindergartenID, log.ClassID, ids)
	if log.TargetType == 2 {
		q = q.Joins("JOIN growth_log_students ls ON ls.student_id=st.id AND ls.log_id=? AND ls.deleted_at IS NULL", log.ID)
	}
	if err := q.Order("sp.is_primary DESC,sp.id").Scan(&links).Error; err != nil {
		return nil, err
	}
	parentIDs := make([]uint64, 0, len(links))
	extras := make(map[uint64]commentAuthor, len(links))
	for _, link := range links {
		if _, ok := extras[link.UserID]; ok {
			continue
		}
		parentIDs = append(parentIDs, link.UserID)
		extras[link.UserID] = commentAuthor{Relation: link.Relation, StudentName: link.StudentName}
	}
	parents, err := loadDedicatedMemberDisplays(ctx, db, log.KindergartenID, domain.ClientRoleParent, parentIDs)
	if err != nil {
		return nil, err
	}
	for i := range rows {
		id := rows[i].UserID
		d := teachers[id]
		if p := parents[id]; p.IdentityID != 0 && d.IdentityID == 0 {
			d = p
		} else {
			delete(extras, id)
			if p.IdentityID != 0 {
				d = memberDisplay{}
			}
		}
		rows[i].User = familyDisplayUser(id, d)
	}
	return extras, nil
}
