//go:build demo

package service

import (
	"gorm.io/gorm"

	"kindergarten-server/internal/demo/portraitcast"
)

var reviewedSoloURLs = portraitcast.SoloURLs()

// Apply this additional limit at the shared parent growth-media query, before
// pagination, counts and ordinary per-child confirmation. It never grants access.
func restrictFamilyPhotoSources(db *gorm.DB) *gorm.DB {
	const folder = "%" + portraitcast.Path + "%"
	return db.Where(`(
        (growth_media.file_url NOT LIKE ? AND COALESCE(growth_media.thumb_url,'') NOT LIKE ?)
        OR (BINARY growth_media.file_url IN ? AND BINARY growth_media.thumb_url = BINARY growth_media.file_url)
    )`, folder, folder, reviewedSoloURLs)
}
