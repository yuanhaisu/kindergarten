package domain

import "time"

// MiniappPair is locked before any operation on both applications.
type MiniappPair struct {
	KindergartenID uint64 `gorm:"primaryKey;autoIncrement:false"`
	Revision       uint64
	BusinessOpen   bool
	CreatedAt      time.Time
	UpdatedAt      time.Time
}

// MiniappEndpoint stores issuance metadata separately from the permanent client ID.
// Never serialize this record to a tenant or accept it as an API request.
type MiniappEndpoint struct {
	ClientID          uint64 `gorm:"primaryKey;autoIncrement:false"`
	KindergartenID    uint64
	Role              string
	Name              string
	Suspended         bool
	AuthVersion       uint64
	CredentialVersion uint64
	VerifiedAt        *time.Time
	ReviewRef         string
	BrandVersion      string
	BuildSHA256       string `gorm:"column:build_sha256"`
	RollbackVersion   string
}
