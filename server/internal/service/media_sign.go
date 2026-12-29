package service

import (
	"context"
	"errors"
	"strconv"
	"strings"
	"time"

	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/internal/storage/oss"
	"kindergarten-server/pkg/media"
)

// PrivateMediaTTL retains the existing one-hour maximum. Policy approval
// and real object-store expiry measurements are separate release gates.
const PrivateMediaTTL = time.Hour

// MediaContext is constructed only after JWT verification. No garden, role
// or business object is taken from the submitted file name, URL or query.
func (s *AuthService) MediaContext(ctx context.Context, files *FileService, claims *auth.AccessClaims, route string) (context.Context, bool, error) {
	if claims == nil {
		return ctx, false, ErrTokenRevoked
	}
	admin := claims.ClientScopeKind == auth.ClientScopeAdminWeb
	dedicated := claims.Dedicated != nil || claims.ClientScopeKind == domain.ClientScopeKindergarten
	if !dedicated && !admin {
		return ctx, false, nil
	}
	uid, err := strconv.ParseUint(claims.UserID, 10, 64)
	if err != nil || uid == 0 {
		return ctx, false, ErrTokenRevoked
	}
	scope := &mediaScope{uid: uid, kg: claims.KindergartenID, route: route, admin: admin}
	if admin {
		if s == nil || s.pairs == nil || s.pairs.db == nil {
			return ctx, false, ErrAuthStorageUnavailable
		}
		scope.db = s.pairs.db
		var kg domain.Kindergarten
		if err := scope.db.WithContext(ctx).Select("id", "app_channel").First(&kg, scope.kg).Error; err != nil {
			return ctx, false, ErrAuthStorageUnavailable
		}
		if kg.AppChannel != domain.AppChannelDedicated {
			return ctx, false, nil
		}
	} else {
		m, ok := sessionFrom(ctx)
		if !ok || m.uid != uid || m.app.KindergartenID != claims.ClientScopeID {
			return ctx, false, ErrTokenRevoked
		}
		scope.db = m.pairs.db
	}
	if files != nil {
		scope.storage, _ = files.oss.(*oss.Storage)
	}
	return context.WithValue(ctx, mediaScopeKey{}, scope), true, nil
}

func (s *AuthService) recheckMediaToken(ctx context.Context, scope *mediaScope, claims *auth.AccessClaims) error {
	if claims == nil || claims.IssuedAt == nil || claims.ExpiresAt == nil || !time.Now().Before(claims.ExpiresAt.Time) || claims.KindergartenID != scope.kg || claims.UserID != strconv.FormatUint(scope.uid, 10) {
		return ErrTokenRevoked
	}
	if claims.ID != "" {
		if s.revoker == nil {
			return ErrAuthStorageUnavailable
		}
		revoked, err := s.revoker.Revoked(ctx, claims.ID)
		if err != nil {
			return ErrAuthStorageUnavailable
		}
		if revoked {
			return ErrTokenRevoked
		}
	}
	return s.ensureTenantEpochCurrent(ctx, scope.uid, claims.IssuedAt.Unix())
}

type mediaRead struct {
	*mediaScope
	role      string
	child     *domain.Student
	tx        *gorm.DB
	files     map[string]domain.File
	photos    map[string][]visiblePhoto
	members   map[string]map[uint64]memberDisplay
	guardians map[uint64]uint64
}

func (r *mediaRead) lock(ctx context.Context) error {
	if r.admin {
		if err := lockDedicatedGarden(r.tx, r.kg); err != nil {
			return authSourceError(err)
		}
		var n int64
		if err := r.tx.Model(&domain.UserRole{}).Where("kindergarten_id=? AND user_id=? AND role='admin'", r.kg, r.uid).Count(&n).Error; err != nil {
			return ErrAuthStorageUnavailable
		}
		if n == 0 {
			return ErrTokenRevoked
		}
		r.role = auth.ClientScopeAdminWeb
		if r.permission != "" {
			permissions := NewAdminAuthzService(repository.NewAdminRepo(r.tx), repository.NewUserRoleRepo(r.tx))
			codes, wildcard, err := permissions.ResolveAdminCodes(ctx, r.kg, r.uid)
			if err != nil {
				return ErrAuthStorageUnavailable
			}
			if !wildcard {
				for _, code := range codes {
					if strings.TrimSpace(code) == r.permission {
						return nil
					}
				}
				return ErrMediaForbidden
			}
		}
		return nil
	}
	m, ok := sessionFrom(ctx)
	if !ok || m.retryOnly || m.proof.ContactID == 0 || r.kg == 0 {
		return ErrTokenRevoked
	}
	r.role = m.proof.Role
	if r.role == domain.ClientRoleTeacher && r.classID != 0 {
		return lockTeacherMedia(ctx, r.tx, &TeacherPortalContext{UserID: r.uid, KindergartenID: r.kg, ClassID: r.classID})
	}
	if m.proof.AlbumReadOnly && (!classAlbumRoute(r.route) || r.studentID == 0) {
		return ErrMediaForbidden
	}
	if err := m.lockSession(r.tx, r.uid, r.kg, r.role); err != nil {
		return err
	}
	if r.role == domain.ClientRoleParent && r.studentID != 0 {
		child, err := currentMediaChild(r.tx, r.kg, r.uid, r.studentID, r.classID, classAlbumRoute(r.route))
		if err != nil {
			return err
		}
		r.child = child
	}
	return nil
}

// Registry changes take the garden lock held by this transaction. Reuse
// that snapshot for the whole batch, but never cache the result of checking
// the local credential, release receipt or brand evidence.
func (r *mediaRead) signingGuard(ctx context.Context, claims *auth.AccessClaims) (func() error, error) {
	m, dedicated := sessionFrom(ctx)
	var state pairState
	if !r.admin {
		if !dedicated || m.pairs == nil {
			return nil, ErrTokenRevoked
		}
		var err error
		state, err = readState(r.tx, r.kg)
		if err != nil {
			return nil, authSourceError(err)
		}
	}
	return func() error {
		if !r.admin {
			app, err := m.pairs.live(state, r.role)
			if err != nil {
				return authSourceError(err)
			}
			if app != m.app {
				return ErrTokenRevoked
			}
		}
		// File reads can block. Check both clocks after they finish.
		if ctx.Err() != nil {
			return ErrAuthStorageUnavailable
		}
		if claims.ExpiresAt == nil || !time.Now().Before(claims.ExpiresAt.Time) {
			return ErrTokenRevoked
		}
		if r.child != nil && classAlbumRoute(r.route) && !dedicatedAlbumAllowed(r.child, albumAccessTime(ctx)) {
			return ErrParentForbidden
		}
		return nil
	}, nil
}

// ResolveMedia freshens authorization immediately before signing. Checks and
// signing share the garden revocation lock. The caller discards every result
// on failure. Neither the old signature nor a raw key is a fallback.
func (s *AuthService) ResolveMedia(ctx context.Context, claims *auth.AccessClaims, refs []media.Reference) (map[media.Reference]string, error) {
	scope := mediaFrom(ctx)
	if scope.db == nil {
		return nil, ErrAuthStorageUnavailable
	}
	if err := s.recheckMediaToken(ctx, scope, claims); err != nil {
		return nil, err
	}
	urls := map[media.Reference]string{}
	err := scope.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		read := mediaRead{mediaScope: scope, tx: tx}
		if err := read.lock(ctx); err != nil {
			return err
		}
		if read.requireConsent {
			if err := read.recheckConsent(ctx); err != nil {
				return err
			}
		}
		mapped := map[media.Reference]string{}
		keys := make([]string, 0, len(refs))
		for _, ref := range refs {
			if avatarField(ref.Field) && oss.TrustedAvatar(ref.Value) {
				urls[ref] = ref.Value
				continue
			}
			key, ok := scope.storage.ManagedKey(ref.Value)
			if !ok {
				continue
			}
			keys = append(keys, key)
			mapped[ref] = key
		}
		if len(keys) == 0 {
			return nil
		}
		if scope.storage == nil || !scope.storage.Configured() {
			return ErrAuthStorageUnavailable
		}
		var rows []domain.File
		if err := tx.Where("file_url IN ?", keys).Find(&rows).Error; err != nil {
			return ErrAuthStorageUnavailable
		}
		read.files = make(map[string]domain.File, len(rows))
		for _, f := range rows {
			if _, seen := read.files[f.FileURL]; seen {
				read.files[f.FileURL] = domain.File{}
				continue
			}
			read.files[f.FileURL] = f
		}
		allowed, err := read.allowedReferences(ctx, mapped)
		if err != nil {
			return err
		}
		if err := s.recheckMediaToken(ctx, scope, claims); err != nil {
			return err
		}
		guard, err := read.signingGuard(ctx, claims)
		if err != nil {
			return err
		}
		// Each reference was authorized separately. A repeated source (for
		// example, a cover and the same full photo) needs only one signature.
		signedSources := make(map[string]string, len(allowed))
		for ref, key := range allowed {
			thumb := ref.Field == "thumb_url" || ref.Field == "thumburl"
			source := key
			if thumb {
				source = oss.ThumbRef(key, read.files[key].FileType)
				if source == "" {
					continue
				}
			}
			if signed, ok := signedSources[source]; ok {
				urls[ref] = signed
				continue
			}
			if err := guard(); err != nil {
				return err
			}
			signed, err := scope.storage.SignRef(source, PrivateMediaTTL, thumb)
			if err != nil || signed == "" || signed == source {
				return ErrAuthStorageUnavailable
			}
			signedSources[source] = signed
			urls[ref] = signed
		}
		// A later denial discards all earlier signatures, including the last
		// one if the grant changed while the signer was running.
		if err := s.recheckMediaToken(ctx, scope, claims); err != nil {
			return err
		}
		return guard()
	})
	if err != nil {
		return nil, err
	}
	return urls, nil
}

func avatarField(field string) bool {
	switch field {
	case "avatar", "student_avatar", "teacher_avatar", "photo":
		return true
	}
	return false
}

func (r *mediaRead) sourceFor(ref media.Reference, key string) (domain.File, bool) {
	f, found := r.files[key]
	return f, found && validMediaSource(f, r.kg) && (ref.FileID == 0 || ref.FileID == f.ID)
}

func (r *mediaRead) allowedReferences(ctx context.Context, mapped map[media.Reference]string) (map[media.Reference]string, error) {
	if r.role == domain.ClientRoleTeacher && r.route == "/api/v1/doctor/health/queue" {
		return r.healthQueueAvatars(mapped)
	}
	out := map[media.Reference]string{}
	if err := r.prepareMemberAvatars(ctx, mapped); err != nil {
		return nil, err
	}
	if err := r.preparePhotos(ctx, mapped); err != nil {
		return nil, err
	}
	for ref, key := range mapped {
		f, valid := r.sourceFor(ref, key)
		if !valid {
			continue
		}
		ok, err := r.canRead(ctx, ref, f)
		if err != nil {
			return nil, err
		}
		if ok {
			out[ref] = key
		}
	}
	return out, nil
}

func (r *mediaRead) canRead(ctx context.Context, ref media.Reference, f domain.File) (bool, error) {
	switch r.route {
	case "/api/v1/common/upload", "/api/v1/common/upload/batch":
		return ref.ID == f.ID && f.UserID == r.uid && mediaFileAllowed(ctx, f, r.kg, r.uid, f.BizType, false), nil
	case "/api/v1/teacher/notices/preview":
		if f.BizType == "notice" {
			if r.classID == 0 {
				return false, nil
			}
			return teacherNoticeFileAllowed(ctx, r.tx, r.kg, r.uid, r.previewNoticeID, f)
		}
	}
	if avatarField(ref.Field) {
		return r.avatar(ctx, ref, f)
	}
	if ref.Field == "logo_url" || ref.Field == "logourl" {
		if f.BizType != "logo" || f.SourceRole != auth.ClientScopeAdminWeb {
			return false, nil
		}
		return existsMedia(r.tx.Model(&domain.Kindergarten{}).Where("id=? AND logo_url=?", r.kg, f.FileURL))
	}
	if r.classID == 0 && !r.admin {
		return false, nil
	}
	switch f.BizType {
	case "growth", "album":
		return r.photo(ref, f), nil
	case "task":
		if ref.Field != "media_url" && ref.Field != "mediaurl" {
			return false, nil
		}
		return r.task(ctx, ref, f)
	case "health":
		return r.health(ref, f)
	case "face":
		if r.admin && r.studentID != 0 && ref.Field == "face_url" && strings.Contains(r.route, "/faces") && f.SourceRole == auth.ClientScopeAdminWeb && f.FileType == "image" {
			return existsMedia(r.tx.Table("student_faces sf").Joins("JOIN students st ON st.id=sf.student_id AND st.deleted_at IS NULL").
				Where("sf.id=? AND sf.student_id=? AND sf.face_url=? AND sf.deleted_at IS NULL AND st.kindergarten_id=?", ref.ID, r.studentID, f.FileURL, r.kg))
		}
	case "notice":
		return r.notice(ref, f)
	case "leave":
		return r.leave(ref, f)
	case "announcement":
		if r.role == domain.ClientRoleParent && r.child != nil && r.route == "/api/v1/parent/home/announcements" &&
			ref.Field == "cover_url" && f.SourceRole == auth.ClientScopeAdminWeb {
			return existsMedia(publishedParentAnnouncements(r.tx, r.kg).Where("id=? AND cover_url=?", ref.ID, f.FileURL))
		}
		if r.admin && strings.Contains(r.route, "/announcements") {
			return r.announcement(f, ref)
		}
	}
	return false, nil
}

func existsMedia(q *gorm.DB) (bool, error) {
	var n int64
	if err := q.Count(&n).Error; err != nil && !errors.Is(err, gorm.ErrRecordNotFound) {
		return false, ErrAuthStorageUnavailable
	}
	return n > 0, nil
}

// Preserve the route's required checks, never the result of an earlier
// permission lookup. The route middleware calls these only on gated groups.
func RequireMediaConsent(ctx context.Context)                 { mediaFrom(ctx).requireConsent = true }
func RequireMediaPermission(ctx context.Context, code string) { mediaFrom(ctx).permission = code }

func (r *mediaRead) recheckConsent(ctx context.Context) error {
	if m, ok := sessionFrom(ctx); ok {
		consent, err := m.consentStatus(r.tx, r.uid)
		if err != nil {
			return ErrAuthStorageUnavailable
		}
		if !consent.Consented {
			return ErrMediaForbidden
		}
		return nil
	}
	if !r.admin {
		return ErrMediaForbidden
	}
	consent, err := repository.NewConsentRepo(r.tx).FindByUserAndVersion(ctx, r.uid, CurrentPrivacyPolicyVersion)
	if err != nil {
		return ErrAuthStorageUnavailable
	}
	if consent == nil {
		return ErrMediaForbidden
	}
	return nil
}
