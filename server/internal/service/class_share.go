package service

import (
	"context"
	"errors"
	"fmt"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
	"kindergarten-server/internal/domain"
)

const sharePolicy = "album-v1"

type classShareState struct {
	StudentID uint64 `json:"student_id"`
	Name      string `json:"name"`
	Allowed   bool   `json:"allowed"`
	Effective bool   `json:"effective"`
	Revision  string `json:"revision"`
}

type shareBinding struct {
	StudentID, ClassID, BindingID, UserID, DecisionID uint64
	Allowed                                           bool
	GrantedAt                                         time.Time
}
type sharePermission struct {
	classID uint64
	since   time.Time
	all     bool
}

// A missing decision, missing guardian, revoked decision or missing child never grants access.
func sharePermissions(ctx context.Context, db *gorm.DB, kg uint64, ids []uint64) (map[uint64]sharePermission, []shareBinding, error) {
	grants := map[uint64]sharePermission{}
	if len(ids) == 0 {
		return grants, nil, nil
	}
	var rows []shareBinding
	err := db.WithContext(ctx).Table("student_parents sp").
		Select("sp.student_id, st.class_id, sp.id binding_id, sp.user_id, d.id decision_id, d.allowed, d.created_at granted_at").
		Joins("JOIN students st ON st.id=sp.student_id AND st.kindergarten_id=? AND st.deleted_at IS NULL AND st.status=1", kg).
		Joins(`LEFT JOIN class_share_decisions d ON d.id=(SELECT MAX(e.id) FROM class_share_decisions e
 WHERE e.kindergarten_id=st.kindergarten_id AND e.student_id=sp.student_id AND e.binding_id=sp.id AND e.user_id=sp.user_id AND e.policy=? AND e.created_at>=COALESCE(sp.updated_at,sp.created_at,'1970-01-01'))`, sharePolicy).
		Where("sp.deleted_at IS NULL AND sp.student_id IN ?", ids).Scan(&rows).Error
	if err != nil {
		return nil, nil, err
	}
	for _, r := range rows {
		g, ok := grants[r.StudentID]
		if !ok {
			g = sharePermission{classID: r.ClassID, all: true}
		}
		g.all = g.all && r.Allowed && r.UserID != 0 && !r.GrantedAt.IsZero()
		if g.since.Before(r.GrantedAt) {
			g.since = r.GrantedAt
		}
		grants[r.StudentID] = g
	}
	return grants, rows, nil
}

func shareRevision(binding, decision uint64) string {
	return fmt.Sprintf("%s:%d:%d", sharePolicy, binding, decision)
}

func (s *ParentPortalService) classShareStates(ctx context.Context, pc *ParentPortalContext) ([]classShareState, error) {
	ids := make([]uint64, 0, len(pc.Students))
	names := map[uint64]string{}
	for _, st := range pc.Students {
		ids = append(ids, st.ID)
		names[st.ID] = st.Name
	}
	grants, rows, err := sharePermissions(ctx, s.db, pc.KindergartenID, ids)
	if err != nil {
		return nil, err
	}
	states := []classShareState{}
	for _, r := range rows {
		if r.UserID == pc.UserID {
			states = append(states, classShareState{r.StudentID, names[r.StudentID], r.Allowed, grants[r.StudentID].all, shareRevision(r.BindingID, r.DecisionID)})
		}
	}
	return states, nil
}

func (s *ParentPortalService) changeClassShare(ctx context.Context, pc *ParentPortalContext, raw any) error {
	body, ok := raw.(map[string]any)
	if !ok || len(body) != 3 || pc == nil || pc.UserID == 0 || pc.KindergartenID == 0 {
		return ErrParentInvalidParams
	}
	sid, ok := body["student_id"].(float64)
	if !ok || sid < 1 || sid > 9007199254740991 || sid != float64(uint64(sid)) {
		return ErrParentInvalidParams
	}
	allowed, ok := body["allowed"].(bool)
	rev, _ := body["revision"].(string)
	if !ok || rev == "" {
		return ErrParentInvalidParams
	}
	revoked := false
	err := s.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		var sp domain.StudentParent
		err := tx.Clauses(clause.Locking{Strength: "UPDATE"}).
			Joins("JOIN students st ON st.id=student_parents.student_id AND st.deleted_at IS NULL AND st.kindergarten_id=? AND st.status=1", pc.KindergartenID).
			Where("student_parents.student_id=? AND student_parents.user_id=?", uint64(sid), pc.UserID).First(&sp).Error
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return ErrParentInvalidParams
		}
		if err != nil {
			return err
		}
		var prev domain.ClassShareDecision
		err = tx.Where("kindergarten_id=? AND student_id=? AND binding_id=? AND user_id=? AND policy=? AND created_at>=?", pc.KindergartenID, sp.StudentID, sp.ID, pc.UserID, sharePolicy, sp.UpdatedAt).Last(&prev).Error
		if err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
			return err
		}
		if rev != shareRevision(sp.ID, prev.ID) {
			return ErrParentInvalidParams
		}
		if prev.ID != 0 && prev.Allowed == allowed {
			return nil
		}
		revoked = prev.Allowed && !allowed
		return tx.Create(&domain.ClassShareDecision{KindergartenID: pc.KindergartenID, StudentID: sp.StudentID, BindingID: sp.ID, UserID: pc.UserID, Allowed: allowed, Policy: sharePolicy}).Error
	})
	if err == nil && revoked {
		LogAlbumOptOut(ctx, AlbumOptOutEvent{KindergartenID: pc.KindergartenID, UserID: pc.UserID, AllowClassShare: false})
	}
	return err
}

// A draft can be previewed for eligibility, but only a recorded first publication
// grants a reader access. Republishing cannot move the cutoff forward.
func classPhotoShared(p domain.AlbumPhoto, ids []uint64, grants map[uint64]sharePermission, classID uint64) bool {
	if len(ids) == 0 || !p.SubjectsConfirmed || p.FirstPublishedAt == nil {
		return false
	}
	for _, id := range ids {
		g := grants[id]
		if !g.all || g.classID != classID || !p.FirstPublishedAt.After(g.since) {
			return false
		}
	}
	return true
}
