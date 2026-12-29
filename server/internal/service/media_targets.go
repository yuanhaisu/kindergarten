package service

import (
	"context"
	"errors"
	"strings"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/pkg/media"
)

// A family profile uses student_parents.id in each contact row. Recheck
// the link for the selected child without exposing any extra IDs in JSON.
func (r *mediaRead) prepareGuardians() error {
	if r.route != "/api/v1/parent/student/profile" {
		return nil
	}
	r.guardians = make(map[uint64]uint64)
	if r.child == nil || r.role != domain.ClientRoleParent || r.child.ID != r.studentID {
		return nil
	}
	var links []domain.StudentParent
	if err := r.tx.Select("id", "user_id").Where("student_id=?", r.studentID).Find(&links).Error; err != nil {
		return ErrAuthStorageUnavailable
	}
	for _, link := range links {
		r.guardians[link.ID] = link.UserID
	}
	return nil
}

func (r *mediaRead) memberRef(ref media.Reference) media.Reference {
	if ref.MemberAvatar && r.guardians != nil {
		ref.ID = r.guardians[ref.ID]
		if ref.ParentID != r.studentID {
			ref.ID = 0
		}
	}
	return ref
}

// The portal context keeps only the first class. A visible notice may
// instead target another current class taught by this viewer. Restrict
// member display to the intersection, including during final signing.
func noticeMemberQuery(q *gorm.DB, noticeID, viewer uint64, role string) *gorm.DB {
	const targets = `EXISTS (SELECT 1 FROM notice_targets nt
		JOIN notices n ON n.id=nt.notice_id AND n.kindergarten_id=nt.kindergarten_id AND n.deleted_at IS NULL
		JOIN classes cl ON cl.id=nt.class_id AND cl.kindergarten_id=nt.kindergarten_id AND cl.status=1 AND cl.deleted_at IS NULL
		JOIN class_teachers viewer ON viewer.class_id=cl.id AND viewer.user_id=? AND viewer.status=1 AND viewer.deleted_at IS NULL
		WHERE nt.notice_id=? AND nt.kindergarten_id=dp.kindergarten_id AND nt.deleted_at IS NULL
		AND (n.status<>? OR n.creator_id=viewer.user_id) AND `
	if role == domain.ClientRoleTeacher {
		return q.Where(targets+`n.creator_id=dp.user_id AND EXISTS (SELECT 1 FROM class_teachers peer
			WHERE peer.class_id=cl.id AND peer.user_id=dp.user_id AND peer.status=1 AND peer.deleted_at IS NULL))`,
			viewer, noticeID, domain.NoticeStatusDraft)
	}
	return q.Where(targets+`EXISTS (SELECT 1 FROM student_parents sp
		JOIN students st ON st.id=sp.student_id AND st.class_id=cl.id AND st.kindergarten_id=nt.kindergarten_id AND st.status=1 AND st.deleted_at IS NULL
		WHERE sp.user_id=dp.user_id AND sp.deleted_at IS NULL))`, viewer, noticeID, domain.NoticeStatusDraft)
}

// Prime one query per represented role under the same lock used to sign.
// A member profile is neither a global user image nor a student's photo.
func (r *mediaRead) prepareMemberAvatars(ctx context.Context, mapped map[media.Reference]string) error {
	if strings.HasPrefix(r.route, "/api/v1/common/") || !r.admin && r.classID == 0 {
		return nil
	}
	if err := r.prepareGuardians(); err != nil {
		return err
	}
	candidates := make(map[string][]uint64)
	for ref, key := range mapped {
		ref = r.memberRef(ref)
		if !ref.MemberAvatar || ref.ID == 0 || ref.ID == r.uid {
			continue
		}
		f, valid := r.sourceFor(ref, key)
		if !valid || f.UserID != ref.ID || f.BizType != "avatar" || f.FileType != "image" {
			continue
		}
		if f.SourceRole == domain.ClientRoleTeacher || f.SourceRole == domain.ClientRoleParent {
			candidates[f.SourceRole] = append(candidates[f.SourceRole], ref.ID)
		}
	}
	r.members = make(map[string]map[uint64]memberDisplay, len(candidates))
	for role, ids := range candidates {
		q, err := dedicatedDisplayQuery(ctx, r.tx, r.kg, role)
		if err != nil {
			return err
		}
		if r.role == domain.ClientRoleTeacher && r.peerNoticeID != 0 {
			q = noticeMemberQuery(q, r.peerNoticeID, r.uid, role)
		} else if !r.admin {
			if role == domain.ClientRoleTeacher {
				q = q.Where("EXISTS (SELECT 1 FROM class_teachers ct WHERE ct.class_id=? AND ct.user_id=dp.user_id AND ct.status=1 AND ct.deleted_at IS NULL)", r.classID)
			} else {
				q = q.Where(`EXISTS (SELECT 1 FROM student_parents sp JOIN students st ON st.id=sp.student_id
					WHERE sp.user_id=dp.user_id AND sp.deleted_at IS NULL AND st.deleted_at IS NULL
					AND st.status=1 AND st.class_id=? AND st.kindergarten_id=?)`, r.classID, r.kg)
			}
		}
		profiles, err := readMemberDisplays(q, ids)
		if err != nil {
			return err
		}
		r.members[role] = profiles
	}
	return nil
}

func (r *mediaRead) avatar(ctx context.Context, ref media.Reference, f domain.File) (bool, error) {
	if f.BizType == "pickup" {
		if !strings.Contains(r.route, "/pickup") {
			return false, nil
		}
		q := r.tx.Table("pickup_authorizations pa").
			Joins("JOIN students st ON st.id=pa.student_id AND st.deleted_at IS NULL AND st.status=1").
			Where("pa.deleted_at IS NULL AND pa.avatar=? AND pa.status=1 AND st.kindergarten_id=?", f.FileURL, r.kg)
		if r.child != nil {
			q = q.Where("st.id=?", r.studentID)
		} else if !r.admin {
			q = q.Where("st.class_id=?", r.classID)
		}
		return existsMedia(q)
	}
	if f.BizType != "avatar" {
		return false, nil
	}
	// Assignment-bound profile and temporary upload previews are separate:
	// owning an uploaded image alone does not make it a current avatar.
	ref = r.memberRef(ref)
	if ref.MemberAvatar && (r.guardians != nil || ref.ID != 0) && ref.ID != f.UserID {
		return false, nil
	}
	if f.UserID == r.uid && mediaFileAllowed(ctx, f, r.kg, r.uid, "avatar", false) {
		profile, err := readDedicatedProfile(ctx, r.tx, r.uid)
		if err != nil {
			return false, err
		}
		key, ok := r.storage.ManagedKey(profile.Avatar)
		if ok && key == f.FileURL {
			return true, nil
		}
	}
	if strings.HasPrefix(r.route, "/api/v1/common/") {
		return false, nil
	}
	if ref.MemberAvatar {
		p, found := r.members[f.SourceRole][ref.ID]
		if !found || ref.ID != f.UserID || p.IdentityID != f.SourceIdentityID ||
			p.ContactID != f.SourceContactID || p.MemberVersion != f.SourceMemberVersion {
			return false, nil
		}
		key, ok := r.storage.ManagedKey(p.Avatar)
		return ok && key == f.FileURL, nil
	}
	q := r.tx.Model(&domain.Student{}).Where("kindergarten_id=? AND status=1 AND avatar=?", r.kg, f.FileURL)
	if ref.ID != 0 {
		q = q.Where("id=?", ref.ID)
	}
	switch {
	case r.admin:
	case r.role == domain.ClientRoleParent:
		q = q.Where("EXISTS (SELECT 1 FROM student_parents sp WHERE sp.student_id=students.id AND sp.user_id=? AND sp.deleted_at IS NULL)", r.uid)
	case r.role == domain.ClientRoleTeacher && r.classID != 0:
		q = q.Where("class_id=?", r.classID)
	default:
		return false, nil
	}
	return existsMedia(q)
}

func (r *mediaRead) task(ctx context.Context, ref media.Reference, f domain.File) (bool, error) {
	if !strings.Contains(r.route, "/tasks") {
		return false, nil
	}
	portal := &ParentPortalService{db: r.tx}
	if r.child != nil && strings.HasSuffix(r.route, "/public-wall") {
		pc := &ParentPortalContext{UserID: r.uid, KindergartenID: r.kg, CurrentStudent: r.child}
		return existsMedia(portal.publicWallQuery(ctx, pc, time.Now().In(shanghaiLoc()).Format("2006-01-02")).
			Where("c.id=? AND c.media_file_id=? AND c.media_url=? AND st.kindergarten_id=?", ref.ID, f.ID, f.FileURL, r.kg))
	}
	base := func() *gorm.DB {
		q := r.tx.Table("task_check_ins c").
			Joins("JOIN parent_tasks t ON t.id=c.task_id AND t.deleted_at IS NULL").
			Joins("JOIN students st ON st.id=c.student_id AND st.deleted_at IS NULL AND st.kindergarten_id=t.kindergarten_id").
			Where("t.kindergarten_id=? AND c.deleted_at IS NULL", r.kg)
		if r.child != nil {
			q = q.Where("c.student_id=? AND ((t.class_id=? AND t.target_student_id=0) OR t.target_student_id=?)", r.studentID, r.classID, r.studentID)
		} else if !r.admin {
			q = q.Where("t.class_id=?", r.classID)
		}
		return q
	}
	if f.SourceRole == domain.ClientRoleParent {
		q := base().Where("c.media_file_id=? AND c.media_url=?", f.ID, f.FileURL)
		// 撤回仍保留原图供当前孩子的家庭在详情里重交。仅 current_checkin
		// 同时带任务、提交和文件三个编号。老师、公开墙和历史各走原有规则。
		if r.role == domain.ClientRoleParent && r.child != nil && r.route == "/api/v1/parent/tasks/:id" &&
			ref.Field == "media_url" && ref.ParentID != 0 && ref.ID != 0 && ref.FileID == f.ID && ref.CheckinID == 0 {
			record := strings.ReplaceAll(c5RecordTaskPredicateSQL, "parent_tasks.", "t.")
			q = q.Where("c.task_id=?", ref.ParentID).Where("(c.withdrawn_at IS NULL OR " + record + ")")
		} else {
			q = q.Where("c.withdrawn_at IS NULL")
		}
		if ref.ID != 0 {
			q = q.Where("c.id=?", ref.ID)
		}
		if ok, err := existsMedia(q); err != nil || ok {
			return ok, err
		}
		if ref.CheckinID == 0 {
			return false, nil
		}
		return existsMedia(base().Joins("JOIN task_checkin_revisions v ON v.check_in_id=c.id AND v.student_id=c.student_id AND v.task_id=c.task_id AND v.kindergarten_id=t.kindergarten_id AND v.deleted_at IS NULL").
			Where("v.id=? AND c.id=? AND v.media_file_id=? AND v.media_url=?", ref.ID, ref.CheckinID, f.ID, f.FileURL))
	}
	if f.SourceRole != domain.ClientRoleTeacher {
		return false, nil
	}
	q := base().Joins("JOIN task_responses tr ON tr.task_id=c.task_id AND tr.kindergarten_id=t.kindergarten_id AND tr.deleted_at IS NULL").
		Where("tr.id=? AND tr.teacher_id=? AND tr.media_file_id=? AND tr.media_url=? AND c.withdrawn_at IS NULL", ref.ID, f.UserID, f.ID, f.FileURL).
		Where("(c.response_id=tr.id OR EXISTS (SELECT 1 FROM task_response_supplements ts WHERE ts.check_in_id=c.id AND ts.response_id=tr.id AND ts.kindergarten_id=t.kindergarten_id AND ts.deleted_at IS NULL))")
	if ok, err := existsMedia(q); err != nil || ok {
		return ok, err
	}
	// Prior response snapshots are readable only through an authorized
	// revision. Never trust a media URL contained in arbitrary JSON.
	if ref.ParentID == 0 {
		return false, nil
	}
	var revision domain.TaskCheckInRevision
	err := base().Joins("JOIN task_checkin_revisions v ON v.check_in_id=c.id AND v.student_id=c.student_id AND v.task_id=c.task_id AND v.kindergarten_id=t.kindergarten_id AND v.deleted_at IS NULL").
		Select("v.*").Where("v.id=?", ref.ParentID).Take(&revision).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	matches := func(s *domain.TaskResponseSnapshot) bool {
		return s != nil && s.ID == ref.ID && s.TeacherID == f.UserID && s.MediaFileID == f.ID && s.MediaURL == f.FileURL
	}
	if matches(revision.ResponseSnapshot) {
		return true, nil
	}
	for i := range revision.SupplementsSnapshot {
		if matches(&revision.SupplementsSnapshot[i]) {
			return true, nil
		}
	}
	return false, nil
}

func noticeAttachmentSource(tx *gorm.DB, kg uint64, key string) *gorm.DB {
	return tx.Table("notice_attachments na").Joins("JOIN notices ON notices.id=na.notice_id AND notices.deleted_at IS NULL").
		Where("na.deleted_at IS NULL AND notices.kindergarten_id=? AND na.file_url=?", kg, key)
}

func teacherNoticeAudience(q *gorm.DB, uid uint64) *gorm.DB {
	// 老师上下文只选首个任教班。非草稿须命中当前任一有效任教班，创建者也不例外。
	return q.Where(`((notices.status=? AND notices.creator_id=?) OR
		(notices.status<>? AND EXISTS (SELECT 1 FROM notice_targets nt
			JOIN classes c ON c.id=nt.class_id AND c.kindergarten_id=nt.kindergarten_id AND c.status=1 AND c.deleted_at IS NULL
			JOIN class_teachers ct ON ct.class_id=c.id AND ct.user_id=? AND ct.status=1 AND ct.deleted_at IS NULL
			WHERE nt.notice_id=notices.id AND nt.kindergarten_id=notices.kindergarten_id AND nt.deleted_at IS NULL)))`,
		domain.NoticeStatusDraft, uid, domain.NoticeStatusDraft, uid)
}

func (r *mediaRead) notice(ref media.Reference, f domain.File) (bool, error) {
	if !strings.Contains(r.route, "/notices") {
		return false, nil
	}
	q := noticeAttachmentSource(r.tx, r.kg, f.FileURL)
	if ref.ID != 0 {
		q = q.Where("na.id=?", ref.ID)
	}
	if ref.ParentID != 0 {
		q = q.Where("notices.id=?", ref.ParentID)
	}
	if r.role == domain.ClientRoleParent {
		if r.child == nil || r.noticeFamily == nil {
			return false, nil
		}
		q = r.noticeFamily(q).Where("notices.status=?", domain.NoticeStatusPublished)
	} else if !r.admin {
		q = teacherNoticeAudience(q, r.uid)
	}
	return existsMedia(q)
}

func (r *mediaRead) leave(ref media.Reference, f domain.File) (bool, error) {
	if !strings.Contains(r.route, "/leaves") || f.SourceRole != domain.ClientRoleParent {
		return false, nil
	}
	q := r.tx.Table("leave_attachments la").Joins("JOIN leave_requests l ON l.id=la.leave_id AND l.deleted_at IS NULL").
		Where("la.deleted_at IS NULL AND la.file_url=? AND l.kindergarten_id=? AND l.applicant_id=?", f.FileURL, r.kg, f.UserID)
	if ref.ID != 0 {
		q = q.Where("la.id=?", ref.ID)
	}
	if ref.ParentID != 0 {
		q = q.Where("l.id=?", ref.ParentID)
	}
	if r.child != nil {
		q = q.Where("l.student_id=? AND l.applicant_id=?", r.studentID, r.uid)
	} else if !r.admin {
		q = q.Where("l.class_id=?", r.classID)
	}
	return existsMedia(q)
}

// Recheck the current roster under a shared lock through signing. The
// teacher's session can remain valid after a student leaves the class.
func (r *mediaRead) assignedHealthStudent(q *gorm.DB) *gorm.DB {
	return q.Clauses(clause.Locking{Strength: "SHARE"}).
		Joins("JOIN classes c ON c.id=st.class_id AND c.kindergarten_id=st.kindergarten_id AND c.status=1 AND c.deleted_at IS NULL").
		Joins("JOIN class_teachers ct ON ct.class_id=c.id AND ct.user_id=? AND ct.status=1 AND ct.deleted_at IS NULL", r.uid).
		Where("st.status=1")
}

// A queue can span several classes. Verify the drop-offs in one query,
// without falling back to the teacher's own profile or the check ID.
func (r *mediaRead) healthQueueAvatars(mapped map[media.Reference]string) (map[media.Reference]string, error) {
	allowed := make(map[media.Reference]string)
	byPickup := make(map[uint64][]media.Reference)
	var ids []uint64
	for ref, key := range mapped {
		if ref.Field != "avatar" || ref.StudentID == 0 || ref.ClassID == 0 || ref.PickupRecordID == 0 {
			continue
		}
		f, valid := r.sourceFor(ref, key)
		if !valid || f.BizType != "avatar" || f.FileType != "image" || f.SourceRole != domain.ClientRoleParent {
			continue
		}
		ids = append(ids, ref.PickupRecordID)
		byPickup[ref.PickupRecordID] = append(byPickup[ref.PickupRecordID], ref)
	}
	if len(ids) == 0 {
		return allowed, nil
	}
	var rows []struct {
		PickupRecordID, StudentID, ClassID uint64
		Avatar                             string
	}
	q := r.tx.Table("pickup_records pr").
		Select("pr.id AS pickup_record_id, pr.student_id, pr.class_id, st.avatar").
		Joins("JOIN students st ON st.id=pr.student_id AND st.class_id=pr.class_id AND st.kindergarten_id=pr.kindergarten_id AND st.deleted_at IS NULL").
		Where("pr.id IN ? AND pr.kindergarten_id=? AND pr.type=? AND pr.deleted_at IS NULL", ids, r.kg, domain.PickupTypeDropOff)
	if err := r.assignedHealthStudent(q).Find(&rows).Error; err != nil {
		return nil, ErrAuthStorageUnavailable
	}
	for _, row := range rows {
		for _, ref := range byPickup[row.PickupRecordID] {
			if ref.StudentID == row.StudentID && ref.ClassID == row.ClassID && mapped[ref] == row.Avatar {
				allowed[ref] = row.Avatar
			}
		}
	}
	return allowed, nil
}

func (r *mediaRead) health(ref media.Reference, f domain.File) (bool, error) {
	if !strings.Contains(r.route, "/health") || f.SourceRole != domain.ClientRoleTeacher && f.SourceRole != auth.ClientScopeAdminWeb {
		return false, nil
	}
	q := r.tx.Table("health_check_media hm").Joins("JOIN morning_health_checks hc ON hc.id=hm.check_id AND hc.deleted_at IS NULL").
		Joins("JOIN students st ON st.id=hc.student_id AND st.kindergarten_id=hc.kindergarten_id AND st.deleted_at IS NULL").
		Where("hc.kindergarten_id=? AND hm.deleted_at IS NULL AND hm.id=? AND hm.file_id=? AND hm.file_url=?", r.kg, ref.ID, f.ID, f.FileURL)
	if ref.ParentID != 0 {
		q = q.Where("hc.id=?", ref.ParentID)
	}
	if r.child != nil {
		q = q.Where("hc.student_id=?", r.studentID)
	} else if !r.admin {
		q = r.assignedHealthStudent(q).Where("hc.class_id=? AND st.class_id=hc.class_id", r.classID)
	}
	return existsMedia(q)
}

func (r *mediaRead) announcement(f domain.File, ref media.Reference) (bool, error) {
	if ref.Field == "cover_url" {
		return existsMedia(r.tx.Model(&domain.Announcement{}).Where("id=? AND kindergarten_id=? AND cover_url=?", ref.ID, r.kg, f.FileURL))
	}
	return existsMedia(r.tx.Table("announcement_attachments aa").Joins("JOIN announcements a ON a.id=aa.announcement_id AND a.deleted_at IS NULL").
		Where("aa.deleted_at IS NULL AND aa.file_url=? AND a.kindergarten_id=? AND a.id=?", f.FileURL, r.kg, ref.ParentID))
}
