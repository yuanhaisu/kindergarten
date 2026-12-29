package service

import (
	"context"
	"strings"

	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/storage/oss"
)

// The scope exists only on one request. The portal resolvers supply the
// selected child/class after checking access, never from a raw query value.
type mediaScopeKey struct{}
type mediaScope struct {
	storage            *oss.Storage
	uid, kg            uint64
	route              string
	db                 *gorm.DB
	classID, studentID uint64
	peerNoticeID       uint64
	previewNoticeID    uint64
	noticeFamily       func(*gorm.DB) *gorm.DB
	admin              bool
	requireConsent     bool
	permission         string
}

func mediaFrom(ctx context.Context) *mediaScope {
	scope, _ := ctx.Value(mediaScopeKey{}).(*mediaScope)
	if scope == nil {
		return &mediaScope{}
	}
	return scope
}

func lockTeacherMedia(ctx context.Context, tx *gorm.DB, tc *TeacherPortalContext) error {
	m, ok := sessionFrom(ctx)
	if !ok {
		return nil
	}
	if m.retryOnly || m.proof.ContactID == 0 || tc == nil || tc.ClassID == 0 {
		return ErrTeacherForbidden
	}
	if err := m.lockGrant(tx, tc.UserID, tc.KindergartenID, domain.ClientRoleTeacher); err != nil {
		return err
	}
	var count int64
	err := tx.Model(&domain.ClassTeacher{}).Joins("JOIN classes cl ON cl.id=class_teachers.class_id AND cl.kindergarten_id=? AND cl.deleted_at IS NULL", tc.KindergartenID).
		Where("class_teachers.user_id=? AND class_teachers.class_id=? AND class_teachers.status=1", tc.UserID, tc.ClassID).Count(&count).Error
	if err != nil {
		return ErrAuthStorageUnavailable
	}
	if count != 1 {
		return ErrTeacherForbidden
	}
	return nil
}

func lockParentMedia(ctx context.Context, tx *gorm.DB, pc *ParentPortalContext) error {
	m, ok := sessionFrom(ctx)
	if !ok {
		return nil
	}
	if m.retryOnly || m.proof.ContactID == 0 || pc == nil || pc.CurrentStudent == nil || pc.CurrentStudent.ID == 0 {
		return ErrParentForbidden
	}
	if err := m.lockGrant(tx, pc.UserID, pc.KindergartenID, domain.ClientRoleParent); err != nil {
		return err
	}
	_, err := currentMediaChild(tx, pc.KindergartenID, pc.UserID, pc.CurrentStudent.ID, pc.CurrentStudent.ClassID, false)
	return err
}

func currentMediaChild(tx *gorm.DB, kg, uid, sid, class uint64, album bool) (*domain.Student, error) {
	var rows []domain.Student
	err := tx.Joins("JOIN student_parents sp ON sp.student_id=students.id AND sp.user_id=? AND sp.deleted_at IS NULL", uid).
		Joins("JOIN classes cl ON cl.id=students.class_id AND cl.kindergarten_id=students.kindergarten_id AND cl.deleted_at IS NULL").
		Where("students.id=? AND students.kindergarten_id=? AND students.class_id=?", sid, kg, class).Limit(2).Find(&rows).Error
	if err != nil {
		return nil, ErrAuthStorageUnavailable
	}
	if len(rows) != 1 || (!album && rows[0].Status != 1) || (album && !dedicatedAlbumAllowed(&rows[0], tx.NowFunc())) {
		return nil, ErrParentForbidden
	}
	return &rows[0], nil
}

// A new reference must come from this assignment, not merely another
// assignment of the same global account. Previously authorized business
// records can outlive their original uploader.
func validMediaSource(f domain.File, kg uint64) bool {
	if kg == 0 || f.KindergartenID != kg || f.ID == 0 || f.UserID == 0 || f.DeletedAt.Valid {
		return false
	}
	// Only canonical object keys belong in the provenance record. Never
	// give a stored signed URL to the signer, even for a known uploader.
	key, ok := (*oss.Storage)(nil).ManagedKey(f.FileURL)
	if !ok || key != f.FileURL || f.ThumbURL != "" && f.ThumbURL != oss.ThumbRef(key, f.FileType) {
		return false
	}
	if f.SourceRole == auth.ClientScopeAdminWeb {
		return f.SourceIdentityID == 0 && f.SourceContactID == 0 && f.SourceMemberVersion == 0
	}
	return f.SourceIdentityID != 0 && f.SourceContactID != 0 && f.SourceMemberVersion != 0 && allowedUpload(f.SourceRole, f.BizType)
}

func mediaFileAllowed(ctx context.Context, f domain.File, kg, uid uint64, biz string, retain bool) bool {
	m, ok := sessionFrom(ctx)
	if !ok {
		if scope := mediaFrom(ctx); scope.admin {
			return scope.uid == uid && scope.kg == kg && validMediaSource(f, kg) && f.SourceRole == auth.ClientScopeAdminWeb && f.BizType == biz && (retain || f.UserID == uid)
		}
		return (f.KindergartenID == 0 || f.KindergartenID == kg) && f.SourceIdentityID == 0 && !oss.ReservedPrivateRef(f.FileURL) && !oss.ReservedPrivateRef(f.ThumbURL)
	}
	if !validMediaSource(f, kg) || m.uid != uid || m.app.KindergartenID != kg || m.proof.ContactID == 0 || m.retryOnly || f.BizType != biz || f.SourceRole != m.proof.Role {
		return false
	}
	return retain || (f.UserID == uid && f.SourceIdentityID == m.proof.IdentityID && f.SourceContactID == m.proof.ContactID && f.SourceMemberVersion == m.proof.MemberVersion)
}

func sourceByKey(tx *gorm.DB, key string) (domain.File, error) {
	var rows []domain.File
	if err := tx.Where("file_url=?", key).Limit(2).Find(&rows).Error; err != nil {
		return domain.File{}, ErrAuthStorageUnavailable
	}
	if len(rows) != 1 || rows[0].FileURL != key {
		return domain.File{}, ErrMediaForbidden
	}
	return rows[0], nil
}

func mediaByReference(ctx context.Context, tx *gorm.DB, kg, uid uint64, biz, ref, thumb string, retain bool) (domain.File, error) {
	store := mediaFrom(ctx).storage
	key, ok := store.ManagedKey(ref)
	if !ok {
		return domain.File{}, ErrMediaForbidden
	}
	if thumb != "" {
		other, valid := store.ManagedKey(thumb)
		if !valid || other != key {
			return domain.File{}, ErrMediaForbidden
		}
	}
	file, err := sourceByKey(tx, key)
	if err != nil {
		return domain.File{}, err
	}
	if !mediaFileAllowed(ctx, file, kg, uid, biz, retain) {
		return domain.File{}, ErrMediaForbidden
	}
	return file, nil
}

// Keep legacy shared references on their existing path. Only an explicit
// allowlist of external avatars can bypass private storage in dedicated mode.
func imageReference(ctx context.Context, tx *gorm.DB, kg, uid uint64, biz, ref string) (string, error) {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return "", nil
	}
	if _, ok := sessionFrom(ctx); !ok {
		if oss.ReservedPrivateRef(ref) {
			return "", ErrMediaForbidden
		}
		return oss.NormalizeRef(ref), nil
	}
	if biz == "avatar" && oss.TrustedAvatar(ref) {
		return ref, nil
	}
	f, err := mediaByReference(ctx, tx, kg, uid, biz, ref, "", false)
	if err != nil {
		return "", err
	}
	if f.FileType != "image" {
		return "", ErrMediaForbidden
	}
	return f.FileURL, nil
}

func checkTeacherTaskMedia(ctx context.Context, tx *gorm.DB, tc *TeacherPortalContext, id uint64, ref string) error {
	if id == 0 {
		return nil
	}
	if err := lockTeacherMedia(ctx, tx, tc); err != nil {
		return err
	}
	var file domain.File
	if err := tx.First(&file, id).Error; err != nil {
		return ErrTeacherInvalidParams
	}
	if file.FileURL != ref || !mediaFileAllowed(ctx, file, tc.KindergartenID, tc.UserID, "task", false) {
		return ErrTeacherInvalidParams
	}
	return nil
}

// Only the member version may differ for a retained image. The attachment
// must still belong to this editable notice and this exact teacher identity.
func teacherNoticeFileAllowed(ctx context.Context, tx *gorm.DB, kg, uid, editID uint64, f domain.File) (bool, error) {
	if f.FileType != "image" {
		return false, nil
	}
	if mediaFileAllowed(ctx, f, kg, uid, "notice", false) {
		return true, nil
	}
	m, ok := sessionFrom(ctx)
	if !ok || editID == 0 || !mediaFileAllowed(ctx, f, kg, uid, "notice", true) ||
		f.UserID != uid || f.SourceIdentityID != m.proof.IdentityID || f.SourceContactID != m.proof.ContactID {
		return false, nil
	}
	q := noticeAttachmentSource(tx, kg, f.FileURL).
		Where("notices.id=? AND notices.creator_id=? AND notices.status IN ?", editID, uid,
			[]domain.NoticeStatus{domain.NoticeStatusDraft, domain.NoticeStatusScheduled})
	return existsMedia(teacherNoticeAudience(q, uid))
}

func checkNoticeMedia(ctx context.Context, tx *gorm.DB, tc *TeacherPortalContext, editID uint64, atts []domain.NoticeAttachment) error {
	if len(atts) == 0 {
		return nil
	}
	if err := lockTeacherMedia(ctx, tx, tc); err != nil {
		return err
	}
	for i := range atts {
		a := &atts[i]
		if _, ok := sessionFrom(ctx); !ok {
			if oss.ReservedPrivateRef(a.FileURL) {
				return ErrTeacherInvalidParams
			}
			continue
		}
		f, err := mediaByReference(ctx, tx, tc.KindergartenID, tc.UserID, "notice", a.FileURL, "", editID != 0)
		if err != nil {
			if err == ErrAuthStorageUnavailable {
				return err
			}
			return ErrTeacherInvalidParams
		}
		ok, err := teacherNoticeFileAllowed(ctx, tx, tc.KindergartenID, tc.UserID, editID, f)
		if err != nil {
			return err
		}
		if !ok {
			return ErrTeacherInvalidParams
		}
		a.FileURL, a.FileName, a.FileSize = f.FileURL, f.FileName, f.FileSize
	}
	return nil
}

func (s *ParentPortalService) withParentMedia(ctx context.Context, pc *ParentPortalContext, hasRef bool, write func(*gorm.DB) error) error {
	db := s.db.WithContext(ctx)
	if _, ok := sessionFrom(ctx); !ok || !hasRef {
		return write(db)
	}
	return db.Transaction(func(tx *gorm.DB) error {
		if err := lockParentMedia(ctx, tx, pc); err != nil {
			return err
		}
		return write(tx)
	})
}

// Administration has no miniapp identity. Its proof is the authenticated
// garden on the admin_web session and the current local administrator role.
func adminMediaReference(ctx context.Context, tx *gorm.DB, kg, uid uint64, biz, ref string) (string, error) {
	return adminMediaReferenceForUpdate(ctx, tx, kg, uid, biz, ref, "")
}

// current must come from this record's persisted field, never the request.
func adminMediaReferenceForUpdate(ctx context.Context, tx *gorm.DB, kg, uid uint64, biz, ref, current string) (string, error) {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return "", nil
	}
	scope := mediaFrom(ctx)
	if !scope.admin {
		if oss.ReservedPrivateRef(ref) {
			return "", ErrMediaForbidden
		}
		return oss.NormalizeRef(ref), nil
	}
	if scope.uid != uid || scope.kg != kg {
		return "", ErrMediaForbidden
	}
	if biz == "avatar" && oss.TrustedAvatar(ref) {
		return ref, nil
	}
	var key string
	verify := func(tx *gorm.DB) error {
		if err := (&mediaRead{mediaScope: scope, tx: tx}).lock(ctx); err != nil {
			return err
		}
		candidate, ok := scope.storage.ManagedKey(ref)
		if !ok {
			return ErrMediaForbidden
		}
		f, err := mediaByReference(ctx, tx, kg, uid, biz, candidate, "", candidate == current)
		if err != nil {
			return err
		}
		if (biz == "logo" || biz == "avatar") && f.FileType != "image" {
			return ErrMediaForbidden
		}
		key = f.FileURL
		return nil
	}
	var err error
	if tx == nil {
		err = scope.db.WithContext(ctx).Transaction(verify)
	} else {
		err = verify(tx)
	}
	return key, err
}

// Retained album entries may have been added by another teacher. A valid,
// unambiguous album or growth image source is still required on publication.
func checkAlbumSources(ctx context.Context, tx *gorm.DB, tc *TeacherPortalContext, photos []domain.AlbumPhoto) error {
	keys := make([]string, 0, len(photos))
	for _, p := range photos {
		if p.FileID == nil || *p.FileID == 0 {
			return ErrTeacherInvalidParams
		}
		keys = append(keys, p.FileURL)
	}
	var files []domain.File
	if err := tx.Where("file_url IN ?", keys).Find(&files).Error; err != nil {
		return err
	}
	byKey := make(map[string]domain.File, len(files))
	for _, f := range files {
		if _, dup := byKey[f.FileURL]; dup {
			return ErrTeacherInvalidParams
		}
		byKey[f.FileURL] = f
	}
	for _, p := range photos {
		f := byKey[p.FileURL]
		if f.ID != *p.FileID || f.FileType != "image" || f.BizType != "album" && f.BizType != "growth" || p.ThumbURL != "" && p.ThumbURL != f.ThumbURL || !mediaFileAllowed(ctx, f, tc.KindergartenID, tc.UserID, f.BizType, true) {
			return ErrTeacherInvalidParams
		}
	}
	return nil
}
