//go:build !demo

package service

import "gorm.io/gorm"

// Ordinary builds have no local rehearsal catalog or additional query.
func restrictFamilyPhotoSources(db *gorm.DB) *gorm.DB { return db }
