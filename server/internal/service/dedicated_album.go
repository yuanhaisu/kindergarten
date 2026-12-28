package service

import (
	"context"
	"net/http"
	"time"

	"kindergarten-server/internal/domain"
)

// Class albums alone have this retention grant. Growth feeds, exports,
// public walls, family records, uploads and subscription routes are not
// covered. Match the registered route pattern, never a user-supplied prefix.
func classAlbumRoute(route string) bool {
	return route == "/api/v1/parent/class-albums" || route == "/api/v1/parent/class-albums/:id"
}

// AlbumReadOnlyRoute is a closed set. Refresh uses its own signed proof and
// undergoes the same live eligibility check before issuing another token.
func AlbumReadOnlyRoute(method, route string) bool {
	switch method {
	case http.MethodGet:
		return classAlbumRoute(route) || route == "/api/v1/parent/students" || route == "/api/v1/common/consent"
	case http.MethodPost:
		return route == "/api/v1/common/consent" || route == "/api/v1/auth/logout"
	}
	return false
}

func albumAccessTime(ctx context.Context) time.Time {
	if m, ok := sessionFrom(ctx); ok && m.pairs != nil && m.pairs.db != nil {
		return m.pairs.db.NowFunc()
	}
	return time.Now()
}

// A future graduation timestamp or an unknown status is not proof of
// eligibility. The inclusive upper bound is shared with the album service.
func dedicatedAlbumAllowed(child *domain.Student, now time.Time) bool {
	if child == nil {
		return false
	}
	switch child.Status {
	case 0, 1:
		return true
	case parentStudentStatusGraduated:
		return child.StatusChangedAt != nil && !child.StatusChangedAt.After(now) && parentAlbumAccessAllowed(child, now)
	default:
		return false
	}
}
