package service

import (
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestModuleAccessAt_StateBoundaries(t *testing.T) {
	startsAt := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	expiresAt := time.Date(2026, 12, 10, 0, 0, 0, 0, time.UTC)
	grant := moduleGrant{StartsAt: startsAt, ExpiresAt: expiresAt}

	cases := []struct {
		name     string
		now      time.Time
		state    string
		readOnly bool
	}{
		{name: "到期前 1ns", now: expiresAt.Add(-time.Nanosecond), state: "active"},
		{name: "到期整点进入宽限", now: expiresAt, state: "grace"},
		{name: "宽限期最后 1ns", now: expiresAt.Add(graceDuration - time.Nanosecond), state: "grace"},
		{name: "宽限期整点降级", now: expiresAt.Add(graceDuration), state: "expired", readOnly: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			access := moduleAccessAt(grant, tc.now)
			assert.Equal(t, tc.state, access.State)
			assert.Equal(t, tc.readOnly, access.ReadOnly)
			require.NotNil(t, access.ExpiresAt)
			require.NotNil(t, access.GraceUntil)
			assert.True(t, access.ExpiresAt.Equal(expiresAt))
			assert.True(t, access.GraceUntil.Equal(expiresAt.Add(graceDuration)))
		})
	}
}
