package repository

import (
	"context"

	"gorm.io/gorm"
)

// Use one preloaded projection for both list and detail queries. A dedicated
// garden may show its own roster name, never an avatar from the shared login.
// Both the garden and creator are determined by the scoped business record.
func businessCreator(kg uint64) func(*gorm.DB) *gorm.DB {
	return func(q *gorm.DB) *gorm.DB {
		return q.Select("users.id,"+RosterNicknameSQL("users", "?", "")+` AS nickname,
			CASE WHEN EXISTS (SELECT 1 FROM kindergartens k WHERE k.id=? AND k.deleted_at IS NULL AND BINARY k.app_channel='shared')
			THEN users.avatar ELSE '' END AS avatar`, kg, kg)
	}
}

func businessReviewer(ctx context.Context, db *gorm.DB, kg, userID uint64) (string, string, bool) {
	displays, err := LoadRosterDisplays(ctx, db, kg, "", []uint64{userID})
	if err != nil {
		return "", "", false
	}
	d, ok := displays[userID]
	return d.Nickname, d.Avatar, ok
}
