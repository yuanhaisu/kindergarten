package service

import (
	"context"
	"errors"

	"gorm.io/gorm"
	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
)

// Caller holds the garden row lock. Keep used rows and soft-delete pending
// invitations so restoring service cannot restore pre-revocation access.
func expireGardenInvitations(tx *gorm.DB, kg uint64) error {
	return tx.Where("kindergarten_id=? AND status=?", kg, domain.TeacherInvitationPending).Delete(&domain.TeacherInvitation{}).Error
}

// ParentTarget is public. Resolve both applications from a verified pair and
// return no garden metadata, task data or authority to open that task.
func (s *PairService) ParentTarget(ctx context.Context, id uint64, appID, version string) (string, error) {
	if id == 0 || !appIDPattern.MatchString(appID) || !issuance.ValidVersion(version) {
		return "", ErrPairInvalid
	}
	teacher, err := s.Resolve(ctx, id, appID, domain.ClientRoleTeacher, version)
	if err != nil {
		return "", ErrPairForbidden
	}
	parent, err := s.ResolvePeer(ctx, teacher)
	if err != nil || parent.Target.Role != domain.ClientRoleParent {
		return "", ErrPairForbidden
	}
	return parent.Target.AppID, nil
}

// entryApp is for garden staff. The garden always comes from authenticated
// context, never from a query parameter or a default application for a role.
func (s *PairService) entryApp(ctx context.Context, kg uint64, role, env string) (LiveMiniapp, error) {
	state, err := s.load(ctx, kg, true)
	if err != nil {
		return LiveMiniapp{}, err
	}
	if state.app(role) == nil {
		return LiveMiniapp{}, ErrEntryChannelMismatch
	}
	staging := s.catalog.Environment == "staging" && (env == "trial" || env == "develop")
	production := s.catalog.Environment == "production" && env == "release"
	if !staging && !production {
		return LiveMiniapp{}, auth.ErrInvalidCodeEnvVersion
	}
	return s.live(state, role)
}

func (s *TeacherService) dedicatedInviteCode(ctx context.Context, kg, uid uint64) ([]byte, error) {
	if s.wx == nil || s.pairs == nil {
		return nil, ErrDedicatedContactReview
	}
	env := s.wx.CodeEnvVersion()
	app, err := s.pairs.entryApp(ctx, kg, domain.ClientRoleTeacher, env)
	if err != nil {
		return nil, ErrDedicatedContactReview
	}
	inv, err := s.teacherInvitation(ctx, kg, uid, "issue")
	if err != nil {
		return nil, err
	}
	if inv == nil || inv.Token == "" || len("invite_code="+inv.Token) > wechatSceneMaxLength {
		return nil, ErrDedicatedContactReview
	}
	png, err := s.wx.GetWXACodeUnlimit(auth.WithWeChatTarget(ctx, app.Target), "invite_code="+inv.Token, "pages/index/index")
	if err != nil || len(png) == 0 {
		return nil, ErrEntryClientUnavailable
	}
	// Don't hold transaction locks across WeChat I/O. Suppress a late result
	// after a roster change, code rotation, application suspension or rollback.
	current, err := s.teacherInvitation(ctx, kg, uid, "read")
	if err != nil || current == nil || current.ID != inv.ID || current.Token != inv.Token {
		return nil, ErrDedicatedContactReview
	}
	now, err := s.pairs.entryApp(ctx, kg, domain.ClientRoleTeacher, env)
	if err != nil || now != app {
		return nil, ErrDedicatedContactReview
	}
	return png, nil
}

func (s *TeacherService) sharePeer(ctx context.Context, kg, classID, taskID uint64) (LiveMiniapp, error) {
	m, ok := sessionFrom(ctx)
	if !ok || m.app.KindergartenID != kg || m.proof.Role != domain.ClientRoleTeacher || m.proof.ContactID == 0 || m.retryOnly {
		return LiveMiniapp{}, ErrDedicatedContactReview
	}
	if _, err := s.pairs.checkGrant(ctx, m.uid, kg, m.app.Target.AppID, m.openID, &m.proof); err != nil {
		return LiveMiniapp{}, ErrDedicatedContactReview
	}
	// An old role.class_id is not evidence of a current class assignment.
	var row domain.ParentTask
	err := s.db.WithContext(ctx).Select("parent_tasks.id").
		Joins("JOIN classes c ON c.id=parent_tasks.class_id AND c.kindergarten_id=parent_tasks.kindergarten_id AND c.status=1 AND c.deleted_at IS NULL").
		Joins("JOIN class_teachers ct ON ct.class_id=c.id AND ct.user_id=? AND ct.status=1 AND ct.deleted_at IS NULL", m.uid).
		Where("parent_tasks.id=? AND parent_tasks.kindergarten_id=? AND parent_tasks.class_id=?", taskID, kg, classID).Take(&row).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return LiveMiniapp{}, ErrDedicatedContactReview
	}
	if err != nil {
		return LiveMiniapp{}, ErrPairUnavailable
	}
	peer, err := s.pairs.ResolvePeer(ctx, m.app)
	if err != nil || peer.Target.Role != domain.ClientRoleParent {
		return LiveMiniapp{}, ErrDedicatedContactReview
	}
	return peer, nil
}
