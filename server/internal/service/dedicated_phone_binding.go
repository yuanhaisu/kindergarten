package service

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"time"

	"gorm.io/gorm"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
)

// A phone code is single use. Serialize only this pending identity across
// instances, from the last receipt check through commit. A MySQL named lock
// belongs to the connection, not a transaction. The exchange holds no row
// locks, and the commit reuses that connection even with a one-slot pool.
func (s *AuthService) commitPhoneBinding(ctx context.Context, m miniSession, in ParentBindPhoneInput, input bindInput) (miniSession, error) {
	if m.retryOnly {
		return commitBinding(m.pairs.db.WithContext(ctx), m, input)
	}
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	var bound miniSession
	var bindErr error
	err := m.pairs.db.WithContext(ctx).Connection(func(db *gorm.DB) error {
		conn, ok := db.Statement.ConnPool.(*sql.Conn)
		if !ok {
			return ErrAuthStorageUnavailable
		}
		unlock, err := lockPhoneBinding(ctx, conn, m.proof.IdentityID)
		if err != nil {
			return err
		}
		defer unlock()

		// Authentication may predate another instance's commit. An existing
		// receipt can only be replayed, never replaced, even if it disappears
		// before the transaction rechecks the exact request and live grant.
		// Connection supplies a single-use GORM statement. Isolate the SELECT
		// so a normal "no receipt" result cannot poison the subsequent BEGIN.
		receipt, err := readBinding(db.Session(&gorm.Session{NewDB: true}), m.proof.IdentityID)
		if err != nil {
			return err
		}
		if receipt != nil {
			if !receipt.matches(m.uid, m.app.KindergartenID, m.proof) || receipt.RequestDigest != input.digest {
				bindErr = ErrTokenRevoked
				return nil
			}
			m.retryOnly = true
		} else {
			input.phone, bindErr = s.exchangeBindingPhone(ctx, m, in)
			if bindErr != nil {
				return nil
			}
		}
		bound, bindErr = commitBinding(db, m, input)
		return nil
	})
	if err != nil {
		return miniSession{}, ErrAuthStorageUnavailable
	}
	return bound, bindErr
}

func (s *AuthService) exchangeBindingPhone(ctx context.Context, m miniSession, in ParentBindPhoneInput) (string, error) {
	resp, err := s.wx.GetPhoneNumber(auth.WithWeChatTarget(ctx, m.app.Target), in.WxPhoneCode)
	if errors.Is(err, auth.ErrInvalidLoginCode) {
		return "", ErrBindPhoneCodeInvalid
	}
	if err != nil || resp == nil || resp.ErrCode != 0 {
		return "", ErrAuthStorageUnavailable
	}
	phone := domain.NormalizeDedicatedPhone(resp.PhoneInfo.PurePhoneNumber)
	if resp.PhoneInfo.CountryCode != "86" || phone == "" {
		return "", ErrBindPhoneCodeInvalid
	}
	if s.bindLimiter != nil && !s.bindLimiter.Allow(ctx, in.ClientIP, m.app.Target.AppID, phone) {
		return "", ErrBindPhoneRateLimited
	}
	return phone, nil
}

func lockPhoneBinding(ctx context.Context, conn *sql.Conn, identityID uint64) (func(), error) {
	// Named locks are server-wide and limited to 64 characters. Scope the
	// name to the database and identity, never to the code or phone number.
	const name = "SHA2(CONCAT(DATABASE(), ':bind-phone:', ?), 256)"
	discard := func() {
		// An uncertain lock owner must never return to the connection pool.
		_ = conn.Raw(func(any) error { return driver.ErrBadConn })
	}
	var acquired int
	if err := conn.QueryRowContext(ctx, "SELECT GET_LOCK("+name+", 1)", identityID).Scan(&acquired); err != nil {
		discard()
		return nil, ErrAuthStorageUnavailable
	}
	if acquired != 1 {
		return nil, ErrAuthStorageUnavailable
	}
	return func() {
		cleanup, cancel := context.WithTimeout(context.WithoutCancel(ctx), time.Second)
		defer cancel()
		var released int
		if err := conn.QueryRowContext(cleanup, "SELECT RELEASE_LOCK("+name+")", identityID).Scan(&released); err != nil || released != 1 {
			discard()
		}
	}, nil
}
