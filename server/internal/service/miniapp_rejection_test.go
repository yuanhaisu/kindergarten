package service_test

import (
	"context"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/auth"
	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
	"kindergarten-server/pkg/requestid"
)

type failedVerification struct {
	*evidenceKeys
	key       auth.WeChatTarget
	err       error
	onRequest func()
}

func (v failedVerification) VerifyDedicated(context.Context, string, string) (auth.WeChatTarget, error) {
	if v.onRequest != nil {
		v.onRequest()
	}
	return v.key, v.err
}

func (d *delivery) failedVerify(ctx context.Context, v failedVerification) error {
	d.t.Helper()
	v.evidenceKeys = d.keys
	_, err := d.restart().WithDelivery(v, d.catalog).Apply(ctx, d.kg.ID, service.PairAction{
		Revision: d.pair.Revision, Action: "verify", Role: v.key.Role, Reason: "例行核验",
	}, "recheck")
	return err
}

func (d *delivery) refreshDetail() service.PairDetail {
	d.t.Helper()
	p, err := d.restart().Detail(context.Background(), d.kg.ID)
	require.NoError(d.t, err)
	return p
}

func TestPairFailedVerificationSurvivesCancellation(t *testing.T) {
	h := authharness.New(t)
	d := prepareDelivery(t, h)
	d.open()
	ctx, cancel := context.WithCancel(requestid.With(service.WithPairAuditIP(context.Background(), "192.0.2.4"), "verify-canceled"))
	defer cancel()
	err := d.failedVerify(ctx, failedVerification{key: d.keys.active[d.pair.Parent.AppID], err: context.Canceled, onRequest: cancel})
	require.ErrorIs(t, err, service.ErrPairUnavailable)
	require.Equal(t, d.pair, d.refreshDetail())
	var log domain.PlatformOperationLog
	require.NoError(t, h.DB.Where("kindergarten_id=? AND operator=? AND action=?", d.kg.ID, "recheck", "verify/parent").Take(&log).Error)
	require.Equal(t, "verify-canceled", log.RequestID)
	require.Equal(t, "192.0.2.4", log.IP)
	require.Contains(t, log.Detail, "failed")
}

func TestPairRevokesOnlyRejectedCurrentCredential(t *testing.T) {
	for _, role := range []string{"teacher", "parent"} {
		t.Run(role, func(t *testing.T) {
			h := authharness.New(t)
			d, other := prepareDelivery(t, h), prepareDelivery(t, h)
			d.open()
			other.open()
			app, peer := d.pair.Teacher, "parent"
			if role == "parent" {
				app, peer = d.pair.Parent, "teacher"
			}
			key := d.keys.active[app.AppID]
			original, err := d.live(role)
			require.NoError(t, err)
			oldPeer, err := d.live(peer)
			require.NoError(t, err)
			// A temporary outage, an unrelated application or a newer,
			// not-yet-approved candidate cannot retire a working grant.
			ctx := context.Background()
			candidate := key
			candidate.Version++
			candidate.Fingerprint = strings.Repeat("c", 64)
			for _, fault := range []failedVerification{
				{key: key, err: context.DeadlineExceeded},
				{key: candidate, err: auth.ErrDedicatedCredentialRejected},
				{key: other.keys.active[other.pair.Teacher.AppID], err: auth.ErrDedicatedCredentialRejected},
			} {
				require.ErrorIs(t, d.failedVerify(ctx, fault), service.ErrPairUnavailable)
				require.Equal(t, d.pair, d.refreshDetail())
			}
			if role == "parent" {
				d.must("close", "", "")
			}
			wasOpen, rev := d.pair.BusinessOpen, d.pair.Revision
			replica := d.restart()
			ctx, cancel := context.WithCancel(ctx)
			defer cancel()
			fault := failedVerification{key: key, err: auth.ErrDedicatedCredentialRejected, onRequest: cancel}
			require.ErrorIs(t, d.failedVerify(ctx, fault), service.ErrPairUnavailable)
			d.pair = d.refreshDetail()
			require.Equal(t, rev+1, d.pair.Revision)
			require.Equal(t, wasOpen, d.pair.BusinessOpen)
			revoked, unaffected := d.pair.Teacher, d.pair.Parent
			if role == "parent" {
				revoked, unaffected = unaffected, revoked
			}
			require.False(t, revoked.Verified)
			require.Nil(t, revoked.VerifiedAt)
			require.True(t, unaffected.Verified)
			_, err = replica.Resolve(context.Background(), d.kg.ID, key.AppID, role, "1")
			require.Error(t, err)
			if wasOpen {
				now, err := d.live(peer)
				require.NoError(t, err)
				require.Equal(t, oldPeer, now)
			} else {
				require.ErrorIs(t, d.act("open", "", ""), service.ErrPairConflict)
			}
			require.Equal(t, other.pair, other.refreshDetail())
			_, err = other.live(role)
			require.NoError(t, err)
			var failure domain.PlatformOperationLog
			require.NoError(t, h.DB.Where("kindergarten_id=? AND operator=?", d.kg.ID, "recheck").Last(&failure).Error)
			require.Contains(t, failure.Detail, "failed")
			require.NotContains(t, failure.Detail, key.Fingerprint)
			// A rejected key cannot come back by reloading an old file.
			require.ErrorIs(t, d.act("verify", role, ""), service.ErrPairConflict)
			d.keys.active[key.AppID] = candidate
			d.must("verify", role, "")
			if !wasOpen {
				d.must("open", "", "")
			}
			renewed, err := d.live(role)
			require.NoError(t, err)
			require.Greater(t, renewed.AuthVersion, original.AuthVersion)
			require.Equal(t, candidate.Version, renewed.Target.Version)
		})
	}
}

func TestPairLateRejectionCannotRetireNewCredential(t *testing.T) {
	d := prepareDelivery(t, authharness.New(t))
	d.open()
	old := d.keys.active[d.pair.Teacher.AppID]
	rev := d.pair.Revision
	err := d.failedVerify(context.Background(), failedVerification{
		key: old, err: auth.ErrDedicatedCredentialRejected,
		onRequest: func() {
			next := old
			next.Version++
			next.Fingerprint = strings.Repeat("b", 64)
			d.keys.active[next.AppID] = next
			d.must("verify", "teacher", "")
		},
	})
	require.ErrorIs(t, err, service.ErrPairConflict)
	got := d.refreshDetail()
	require.Equal(t, rev+1, got.Revision)
	require.True(t, got.Teacher.Verified)
	now, err := d.live("teacher")
	require.NoError(t, err)
	require.Equal(t, old.Version+1, now.Target.Version)
}
