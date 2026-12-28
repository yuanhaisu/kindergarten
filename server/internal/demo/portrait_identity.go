package demo

import (
	"time"

	"gorm.io/gorm"
	d "kindergarten-server/internal/domain"
	svc "kindergarten-server/internal/service"
)

// PortraitMembers lives in the private workspace only. Positions follow the
// class, teacher-title, student and primary-first order of the content pack.
// Store the IDs returned at enrollment so a swap between families is visible
// even when all headcounts still match. Older, shared rehearsals lack this map.
type PortraitMembers struct {
	Teachers []uint64
	Parents  [][]uint64
}

// PortraitIdentity exposes no personal or application identifiers. A complete
// roster is useful for local checks but says nothing about WeChat sign-in.
type PortraitIdentity struct {
	Channel                      string
	RosterReady                  bool
	Teachers, Parents, Students  int
	PendingContacts              int
	PairRegistered, BusinessOpen bool
	PairRevision                 uint64
	Findings                     []string
}

type portraitStaffKey struct {
	class uint64
	title d.TeacherTitle
}

type portraitHomeKey struct {
	student uint64
	primary bool
}

type portraitRosterCheck struct {
	staff   map[portraitStaffKey]uint64
	homes   map[portraitHomeKey]d.StudentParent
	classes map[uint64]uint64
	pickups map[uint64]uint64
	members map[uint64]string
}

const (
	portraitClassCount   = 6
	portraitClassSize    = 20
	portraitStudentCount = portraitClassCount * portraitClassSize
	portraitTeacherCount = portraitClassCount * 3
	portraitParentCount  = 178
	portraitMemberCount  = portraitTeacherCount + portraitParentCount
)

func inspectPortraitIdentity(tx *gorm.DB, r Roster, k uint64) (*PortraitIdentity, error) {
	if !r.Portrait || k == 0 {
		return nil, ErrGuard
	}
	var kg d.Kindergarten
	if err := tx.Select("id", "app_channel").First(&kg, k).Error; err != nil {
		return nil, err
	}
	out := &PortraitIdentity{Channel: kg.AppChannel, Findings: []string{}}
	if out.Channel != d.AppChannelDedicated && out.Channel != d.AppChannelShared {
		return nil, ErrGuard
	}
	check, err := loadPortraitRoster(tx, k, out)
	if err != nil {
		return nil, err
	}
	if !check.matches(r, out.Channel) {
		out.Findings = append(out.Findings, "请复核六班师生、主家长、家庭关系及有效接送授权。")
	}
	if out.Channel == d.AppChannelDedicated {
		if err := requirePortraitContacts(tx); err != nil {
			return nil, err
		}
		var verified []struct {
			UserID uint64
			Role   string
		}
		if err := tx.Table("dedicated_contacts AS dc").
			Select("dc.user_id, dc.role").
			Joins("JOIN users u ON u.id=dc.user_id AND u.deleted_at IS NULL AND u.phone=''").
			Where("dc.kindergarten_id=? AND dc.active=1 AND dc.confirmed=1 AND dc.auth_version>0", k).
			Scan(&verified).Error; err != nil {
			return nil, err
		}
		for _, v := range verified {
			if check.members[v.UserID] == v.Role {
				delete(check.members, v.UserID)
			}
		}
		out.PendingContacts = len(check.members)
		if out.PendingContacts > 0 || len(verified) != portraitMemberCount {
			out.Findings = append(out.Findings, "请在园所后台核对本园老师和家长的专属预录及在职状态。")
		}
	}
	out.RosterReady = len(out.Findings) == 0
	if out.Channel == d.AppChannelDedicated {
		pair, err := svc.NewPairService(tx).Detail(tx.Statement.Context, k)
		if err != nil {
			return nil, err
		}
		out.PairRevision = pair.Revision
		out.PairRegistered = pair.Revision != 0 && pair.Teacher != nil && pair.Parent != nil
		out.BusinessOpen = out.PairRegistered && pair.BusinessOpen
	}
	return out, nil
}

// Even a soft-deleted second school is evidence of a mixed installation.
func singlePortraitSchool(tx *gorm.DB, k uint64) bool {
	if tx == nil || k == 0 {
		return false
	}
	var ids []uint64
	err := tx.Unscoped().Model(&d.Kindergarten{}).Limit(2).Pluck("id", &ids).Error
	return err == nil && len(ids) == 1 && ids[0] == k
}

func loadPortraitRoster(tx *gorm.DB, k uint64, out *PortraitIdentity) (*portraitRosterCheck, error) {
	check := &portraitRosterCheck{
		staff: map[portraitStaffKey]uint64{}, homes: map[portraitHomeKey]d.StudentParent{},
		classes: map[uint64]uint64{}, pickups: map[uint64]uint64{}, members: map[uint64]string{},
	}
	var classes int64
	if !singlePortraitSchool(tx, k) {
		return nil, ErrGuard
	}
	if err := tx.Model(&d.Class{}).Where("kindergarten_id=? AND status=1", k).Count(&classes).Error; err != nil {
		return nil, err
	}
	var members []d.UserRole
	if err := tx.Model(&d.UserRole{}).Select("user_roles.user_id,user_roles.role").
		Joins("JOIN users u ON u.id=user_roles.user_id AND u.deleted_at IS NULL").
		Where("user_roles.kindergarten_id=? AND user_roles.role IN ('teacher','parent')", k).
		Find(&members).Error; err != nil {
		return nil, err
	}
	for _, m := range members {
		check.members[m.UserID] = m.Role
	}

	var staff []d.ClassTeacher
	if err := tx.Model(&d.ClassTeacher{}).Select("class_teachers.user_id,class_teachers.title,class_teachers.class_id").
		Joins("JOIN classes c ON c.id=class_teachers.class_id AND c.deleted_at IS NULL AND c.status=1").
		Joins("JOIN teacher_profiles tp ON tp.user_id=class_teachers.user_id AND tp.kindergarten_id=c.kindergarten_id AND tp.deleted_at IS NULL AND tp.status=1").
		Where("c.kindergarten_id=? AND class_teachers.status=1", k).Find(&staff).Error; err != nil {
		return nil, err
	}
	for _, t := range staff {
		check.staff[portraitStaffKey{t.ClassID, t.Title}] = t.UserID
	}

	var students []d.Student
	if err := tx.Select("id", "class_id").Where("kindergarten_id=? AND status=1", k).Find(&students).Error; err != nil {
		return nil, err
	}
	for _, s := range students {
		check.classes[s.ID] = s.ClassID
	}

	var homes []d.StudentParent
	if err := tx.Model(&d.StudentParent{}).Select("student_parents.user_id,student_parents.student_id,student_parents.is_primary,student_parents.relation").
		Joins("JOIN students st ON st.id=student_parents.student_id AND st.deleted_at IS NULL AND st.status=1").
		Joins("JOIN parent_profiles pp ON pp.user_id=student_parents.user_id AND pp.kindergarten_id=st.kindergarten_id AND pp.deleted_at IS NULL AND pp.status=1").
		Where("st.kindergarten_id=?", k).Find(&homes).Error; err != nil {
		return nil, err
	}
	for _, h := range homes {
		check.homes[portraitHomeKey{h.StudentID, h.IsPrimary}] = h
	}

	families, err := loadPickupFamilies(tx, k)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	for sid, family := range families {
		if primary := family.uniquePickup(now); primary != nil {
			check.pickups[sid] = primary.CreatorID
		}
	}
	out.Teachers, out.Students, out.Parents = len(staff), len(students), len(homes)
	if classes != portraitClassCount || len(members) != portraitMemberCount || len(staff) != portraitTeacherCount || len(homes) != portraitParentCount || len(students) != portraitStudentCount {
		out.Findings = append(out.Findings, "写实样板应有 6 个班、18 位老师、120 名幼儿及 178 位家长，请复核在册人数。")
	}
	return check, nil
}

func (c *portraitRosterCheck) matches(r Roster, channel string) bool {
	m := r.PortraitMembers
	if len(r.Groups) != portraitClassCount || len(c.members) != portraitMemberCount || len(c.staff) != portraitTeacherCount ||
		len(c.classes) != portraitStudentCount || len(c.homes) != portraitParentCount {
		return false
	}
	if (m != nil) != (channel == d.AppChannelDedicated) ||
		m != nil && (len(m.Teachers) != portraitTeacherCount || len(m.Parents) != portraitStudentCount) {
		return false
	}
	seen := map[uint64]bool{}
	children := map[uint64]bool{}
	for i, g := range r.Groups {
		if g.Class == 0 || len(g.Students) != portraitClassSize {
			return false
		}
		for j, title := range []d.TeacherTitle{d.TeacherTitleHead, d.TeacherTitleAssistant, d.TeacherTitleNursery} {
			id := c.staff[portraitStaffKey{g.Class, title}]
			if seen[id] || c.members[id] != "teacher" || j == 0 && id != g.Teacher ||
				i == 0 && id != r.Authors[j] || m != nil && id != m.Teachers[3*i+j] {
				return false
			}
			seen[id] = true
		}
		for j, sid := range g.Students {
			if sid == 0 || children[sid] || c.classes[sid] != g.Class {
				return false
			}
			children[sid] = true
			n := portraitClassSize*i + j
			parents := portraitRelations(n)
			if m != nil && len(m.Parents[n]) != len(parents) {
				return false
			}
			for p, relation := range parents {
				h := c.homes[portraitHomeKey{sid, p == 0}]
				id := h.UserID
				if seen[id] || c.members[id] != "parent" || h.Relation != relation ||
					p == 0 && c.pickups[sid] != id || n == 0 && id != r.Parent || n == 1 && id != r.LeaveParent ||
					m != nil && id != m.Parents[n][p] {
					return false
				}
				seen[id] = true
			}
		}
	}
	return true
}
