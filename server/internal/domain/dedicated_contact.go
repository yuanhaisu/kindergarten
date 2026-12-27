package domain

import (
	"regexp"
	"strings"
)

// DedicatedContact is scoped to one kindergarten and role. It is never a password login.
type DedicatedContact struct {
	ID             uint64 `gorm:"primaryKey"`
	KindergartenID uint64
	Role           string
	UserID         uint64
	Phone          string `json:"-"`
	AuthVersion    uint64
	Active         bool
	Confirmed      bool
}

func (DedicatedContact) TableName() string { return "dedicated_contacts" }

var dedicatedPhonePattern = regexp.MustCompile(`^(?:\+86[ -]?)?(1[3-9][0-9])[ -]?([0-9]{4})[ -]?([0-9]{4})$`)

// NormalizeDedicatedPhone returns the only accepted storage and lookup form.
// Invalid numbers return the empty string, which must never select a member.
func NormalizeDedicatedPhone(phone string) string {
	parts := dedicatedPhonePattern.FindStringSubmatch(strings.TrimSpace(phone))
	if parts == nil {
		return ""
	}
	return parts[1] + parts[2] + parts[3]
}
