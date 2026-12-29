package service

import (
	"context"
	"errors"
	"time"

	"gorm.io/gorm"
)

type miniConsent struct {
	IdentityID     uint64
	KindergartenID uint64
	Role           string
	PolicyVersion  string
	ActorID        uint64
	ConsentedAt    time.Time
}

func (miniConsent) TableName() string { return "miniapp_consents" }

// Consent follows the exact WeChat identity within the same registered pair.
// Transferring a pending identity never copies the roster account's approvals.
// Binding a replacement identity, even with the same phone, requires a new row.
func (m miniSession) consentStatus(tx *gorm.DB, userID uint64) (*ConsentStatus, error) {
	if m.uid != userID || m.proof.IdentityID == 0 {
		return nil, ErrTokenRevoked
	}
	var found []miniConsent
	err := tx.Where("identity_id=? AND kindergarten_id=? AND role=? AND policy_version=?", m.proof.IdentityID, m.app.KindergartenID, m.proof.Role, CurrentPrivacyPolicyVersion).Limit(1).Find(&found).Error
	if err != nil {
		return nil, ErrAuthStorageUnavailable
	}
	result := &ConsentStatus{PolicyVersion: CurrentPrivacyPolicyVersion}
	if len(found) == 1 {
		result.Consented = true
		result.ConsentedAt = &found[0].ConsentedAt
	}
	return result, nil
}

func (m miniSession) recordConsent(ctx context.Context, uid uint64, source string) (*ConsentStatus, error) {
	if source != m.proof.Role {
		return nil, ErrConsentSourceInvalid
	}
	var status *ConsentStatus
	err := m.pairs.db.WithContext(ctx).Transaction(func(tx *gorm.DB) error {
		if e := m.lockSession(tx, uid, m.app.KindergartenID, source); e != nil {
			return e
		}
		var e error
		status, e = m.consentStatus(tx, uid)
		if e != nil || status.Consented {
			return e
		}
		record := miniConsent{IdentityID: m.proof.IdentityID, KindergartenID: m.app.KindergartenID, Role: source, PolicyVersion: CurrentPrivacyPolicyVersion, ActorID: uid, ConsentedAt: time.Now().UTC()}
		if e = tx.Create(&record).Error; e != nil {
			return ErrAuthStorageUnavailable
		}
		status, e = m.consentStatus(tx, uid)
		if e == nil && m.proof.ContactID == 0 {
			// Pending identities do not have a member write guard.
			return m.lockApp(tx)
		}
		return e
	})
	if err != nil {
		if errors.Is(err, ErrTokenRevoked) || errors.Is(err, ErrClientIdentityConflict) {
			return nil, ErrTokenRevoked
		}
		// Transaction start and commit can fail outside the callback as well.
		return nil, ErrAuthStorageUnavailable
	}
	return status, nil
}
