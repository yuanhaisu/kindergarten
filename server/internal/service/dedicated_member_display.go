package service

import (
	"context"
	"strings"

	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
)

// memberDisplay is an internal projection. Never send the binding coordinates
// to a client. They let the media resolver compare the current file source.
type memberDisplay struct {
	Name, Avatar                         string
	IdentityID, ContactID, MemberVersion uint64
}

// dedicatedDisplayQuery is shared by display and pre-pagination nickname
// filters. Callers still restrict the result to their authorized member IDs
// and require exactly one row per dp.user_id.
func dedicatedDisplayQuery(ctx context.Context, db *gorm.DB, kg uint64, role string) (*gorm.DB, error) {
	if kg == 0 || (role != domain.ClientRoleTeacher && role != domain.ClientRoleParent) {
		return nil, ErrMediaForbidden
	}
	// As in assignmentContact, support a legacy member in several gardens
	// but reject mixed roles, unscoped roles and duplicate local grants.
	q := db.WithContext(ctx).Table("dedicated_user_profiles AS dp").
		Joins("JOIN users u ON u.id=dp.user_id AND u.deleted_at IS NULL").
		Joins(`JOIN kindergartens k ON k.id=dp.kindergarten_id AND BINARY k.app_channel='dedicated'
			AND BINARY k.status='active' AND k.deleted_at IS NULL`).
		Joins("JOIN miniapp_pairs p ON p.kindergarten_id=k.id AND p.business_open=1 AND p.revision>0").
		Joins(`JOIN miniapp_endpoints e ON e.kindergarten_id=k.id AND BINARY e.role=BINARY dp.source_role
			AND e.suspended=0 AND e.verified_at IS NOT NULL AND e.auth_version>0 AND e.credential_version>0`).
		Joins(`JOIN clients c ON c.id=e.client_id AND c.scope_id=k.id AND BINARY c.scope_kind='kindergarten'
			AND BINARY c.role=BINARY e.role AND BINARY c.status='enabled' AND c.deleted_at IS NULL`).
		Joins("JOIN user_identities i ON i.id=dp.identity_id AND i.user_id=u.id AND BINARY i.app_id=BINARY c.app_id AND i.open_id<>''").
		Joins(`JOIN dedicated_contacts dc ON dc.id=dp.contact_id AND dc.user_id=u.id AND dc.kindergarten_id=k.id
			AND BINARY dc.role=BINARY dp.source_role AND dc.auth_version=dp.member_version AND dc.active=1 AND dc.confirmed=1`).
		Joins("JOIN user_roles r ON r.user_id=u.id AND r.kindergarten_id=k.id AND BINARY r.role=BINARY dp.source_role AND r.deleted_at IS NULL").
		Where("dp.kindergarten_id=? AND BINARY dp.source_role=?", kg, role).
		Where(`NOT EXISTS (SELECT 1 FROM user_roles other WHERE other.user_id=u.id AND other.deleted_at IS NULL
			AND (BINARY other.role<>BINARY r.role OR COALESCE(other.kindergarten_id,0)=0
				OR (other.kindergarten_id=k.id AND other.id<>r.id)))`)
	if role == domain.ClientRoleTeacher {
		q = q.Joins("JOIN teacher_profiles t ON t.user_id=u.id AND t.kindergarten_id=k.id AND t.status=1 AND t.deleted_at IS NULL")
	} else {
		q = q.Joins("JOIN parent_profiles pp ON pp.user_id=u.id AND pp.kindergarten_id=k.id AND pp.status=1 AND pp.deleted_at IS NULL").
			Where(`EXISTS (SELECT 1 FROM student_parents sp
				JOIN students st ON st.id=sp.student_id AND st.status=1 AND st.deleted_at IS NULL
				JOIN classes cl ON cl.id=st.class_id AND cl.kindergarten_id=st.kindergarten_id AND cl.deleted_at IS NULL
				WHERE sp.user_id=u.id AND st.kindergarten_id=k.id AND sp.deleted_at IS NULL)`)
	}
	return q, nil
}

// Resolve current profiles without substituting the viewer's identity,
// business names or global accounts. A missing entry means no display data.
func loadDedicatedMemberDisplays(ctx context.Context, db *gorm.DB, kg uint64, role string, ids []uint64) (map[uint64]memberDisplay, error) {
	q, err := dedicatedDisplayQuery(ctx, db, kg, role)
	if err != nil {
		return nil, err
	}
	return readMemberDisplays(q, ids)
}

func readMemberDisplays(q *gorm.DB, ids []uint64) (map[uint64]memberDisplay, error) {
	out := make(map[uint64]memberDisplay, len(ids))
	if len(ids) == 0 {
		return out, nil
	}
	var rows []dedicatedUserProfile
	if err := q.Select(`dp.user_id, MAX(dp.nickname) AS nickname, MAX(dp.avatar) AS avatar,
		MAX(dp.identity_id) AS identity_id, MAX(dp.contact_id) AS contact_id, MAX(dp.member_version) AS member_version`).
		Where("dp.user_id IN ?", ids).Group("dp.user_id").Having("COUNT(*) = 1").Find(&rows).Error; err != nil {
		return nil, ErrAuthStorageUnavailable
	}
	for _, r := range rows {
		out[r.UserID] = memberDisplay{
			Name: strings.TrimSpace(r.Nickname), Avatar: r.Avatar,
			IdentityID: r.IdentityID, ContactID: r.ContactID, MemberVersion: r.MemberVersion,
		}
	}
	return out, nil
}
