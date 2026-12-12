package domain

import (
	"testing"
	"time"
)

func TestPickupAuthorizationValidAtRequiresAllowPickup(t *testing.T) {
	now := time.Date(2026, 12, 11, 10, 0, 0, 0, time.UTC)
	expire := now.Add(time.Hour)
	base := PickupAuthorization{
		Status:       1,
		ReviewStatus: 1,
		AllowPickup:  true,
		ExpireAt:     &expire,
	}

	if !base.ValidAt(now) {
		t.Fatal("有效且允许接送的授权应通过")
	}
	base.AllowPickup = false
	if base.ValidAt(now) {
		t.Fatal("关闭允许接走后不得继续视为有效接送授权")
	}
}
