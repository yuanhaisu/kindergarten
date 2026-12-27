package service

import (
	"context"
	"strings"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/repository"
	"kindergarten-server/pkg/media"
)

type visiblePhoto struct {
	id, owner uint64
	album     bool
}

// Re-evaluate the actual photo sets in bulk. A cover and a thumbnail use
// exactly the same authorization as the underlying full-size photograph.
func (r *mediaRead) preparePhotos(ctx context.Context, refs map[media.Reference]string) error {
	keys := make([]string, 0, len(refs))
	for _, key := range refs {
		f := r.files[key]
		if validMediaSource(f, r.kg) && (f.BizType == "album" || f.BizType == "growth") {
			keys = append(keys, key)
		}
	}
	if len(keys) == 0 || (!r.admin && r.classID == 0) {
		return nil
	}
	r.photos = map[string][]visiblePhoto{}
	if strings.Contains(r.route, "/growth/") || strings.Contains(r.route, "/growth-") {
		if err := r.growthPhotos(ctx, keys); err != nil {
			return err
		}
	}
	if strings.Contains(r.route, "/albums") || strings.Contains(r.route, "/class-albums") || strings.HasSuffix(r.route, "/growth/album") {
		if err := r.albumPhotos(ctx, keys); err != nil {
			return err
		}
	}
	return nil
}

func (r *mediaRead) growthPhotos(ctx context.Context, keys []string) error {
	q := r.tx.Model(&domain.GrowthMedia{}).Where("growth_media.kindergarten_id=? AND growth_media.file_url IN ?", r.kg, keys)
	direct := r.route == "/api/v1/teacher/growth/media/upload"
	if direct {
		q = q.Where("growth_media.log_id IS NULL AND growth_media.uploader_id=? AND growth_media.class_id=?", r.uid, r.classID)
	} else {
		q = q.Joins("JOIN growth_daily_logs ON growth_daily_logs.id=growth_media.log_id AND growth_daily_logs.deleted_at IS NULL AND growth_daily_logs.kindergarten_id=growth_media.kindergarten_id AND growth_daily_logs.class_id=growth_media.class_id")
		switch {
		case r.child != nil:
			pc := &ParentPortalContext{KindergartenID: r.kg, UserID: r.uid, CurrentStudent: r.child}
			where, args := growthLogVisibilityWhere(r.kg, nil, r.child)
			q = q.Scopes(parentGrowthPhotoScope(pc)).Where(where, args...)
		case !r.admin:
			q = q.Where("growth_media.class_id=?", r.classID)
		}
	}
	var rows []domain.GrowthMedia
	if err := q.Find(&rows).Error; err != nil {
		return err
	}
	var ids []uint64
	for _, row := range rows {
		ids = append(ids, row.ID)
	}
	var confirmed map[uint64][]uint64
	if r.child != nil {
		var err error
		confirmed, err = (&ParentPortalService{db: r.tx}).confirmedMediaStudents(ctx, ids)
		if err != nil {
			return err
		}
	}
	for _, row := range rows {
		f := r.files[row.FileURL]
		if f.BizType != "growth" || f.UserID != row.UploaderID || f.SourceRole != domain.ClientRoleTeacher {
			continue
		}
		if r.child != nil && !parentSoloPhotoAllowed(confirmed[row.ID], r.child) {
			continue
		}
		if direct && !mediaFileAllowed(ctx, f, r.kg, r.uid, "growth", false) {
			continue
		}
		p := visiblePhoto{id: row.ID}
		if row.LogID != nil {
			p.owner = *row.LogID
		}
		r.photos[f.FileURL] = append(r.photos[f.FileURL], p)
	}
	return nil
}

func (r *mediaRead) albumPhotos(ctx context.Context, keys []string) error {
	if r.child != nil && !parentAlbumAccessAllowed(r.child, albumAccessTime(ctx)) {
		return nil
	}
	q := r.tx.Model(&domain.Album{}).Where("kindergarten_id=?", r.kg).
		Where("EXISTS (SELECT 1 FROM album_photos ap WHERE ap.album_id=albums.id AND ap.deleted_at IS NULL AND ap.file_url IN ?)", keys)
	if r.child != nil {
		// Same published album scope used by the read path, including transfers.
		q = repository.NewAlbumRepo(r.tx).StudentAlbumQuery(ctx, r.kg, r.classID, r.studentID).
			Where("EXISTS (SELECT 1 FROM album_photos ap WHERE ap.album_id=albums.id AND ap.deleted_at IS NULL AND ap.file_url IN ?)", keys)
	} else if !r.admin {
		q = q.Where("class_id=?", r.classID)
	}
	var albums []domain.Album
	if err := q.Find(&albums).Error; err != nil {
		return err
	}
	if len(albums) == 0 {
		return nil
	}
	ids := make([]uint64, 0, len(albums))
	for _, a := range albums {
		ids = append(ids, a.ID)
	}
	var photos map[uint64][]domain.AlbumPhoto
	var links map[uint64][]uint64
	var permissions map[uint64]sharePermission
	var err error
	if r.child != nil {
		photos, links, permissions, err = (&ParentPortalService{db: r.tx}).parentAlbumPhotoSources(ctx, r.kg, ids)
	} else {
		photos, err = repository.NewAlbumRepo(r.tx).ListPhotosByAlbumIDs(ctx, ids)
	}
	if err != nil {
		return err
	}
	for _, a := range albums {
		visible := photos[a.ID]
		if r.child != nil {
			scope := ParentAlbumScopeAll
			if strings.HasSuffix(r.route, "/growth/album") {
				scope = ParentAlbumScopeMine
			}
			visible = visibleClassPhotos(visible, links, permissions, r.child, a.ClassID, scope)
		}
		for _, p := range visible {
			f := r.files[p.FileURL]
			if p.FileID == nil || *p.FileID != f.ID || f.SourceRole != domain.ClientRoleTeacher || f.FileType != "image" {
				continue
			}
			r.photos[p.FileURL] = append(r.photos[p.FileURL], visiblePhoto{id: p.ID, owner: a.ID, album: true})
		}
	}
	return nil
}

func (r *mediaRead) photo(ref media.Reference, f domain.File) bool {
	for _, p := range r.photos[f.FileURL] {
		if ref.Source == "class_album" && !p.album || ref.Source == "growth" && p.album {
			continue
		}
		switch ref.Field {
		case "cover_url", "cover_urls", "coverurl", "coverurls":
			if p.album && p.owner == ref.ID {
				return true
			}
		case "file_url", "fileurl", "thumb_url", "thumburl":
			if ref.ID != 0 && ref.ID == p.id && (ref.ParentID == 0 || p.owner == ref.ParentID) {
				return true
			}
			if ref.ID == 0 && ref.ParentID != 0 && ref.ParentID == p.owner {
				return true
			}
		}
	}
	return false
}
