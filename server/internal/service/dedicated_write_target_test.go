package service

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"
	"kindergarten-server/internal/domain"
)

func TestDedicatedTeacherWriteTargetOnlyNarrows(t *testing.T) {
	const role = domain.ClientRoleTeacher
	for _, tc := range []struct {
		label        string
		class, child uint64
	}{{"different-child", 21, 32}, {"different-class", 22, 31}, {"all-children", 21, 0}} {
		t.Run(tc.label, func(t *testing.T) {
			m := miniSession{uid: 1, write: &writeScope{}}
			m.app.KindergartenID = 11
			m.proof.Role = role
			ctx := m.context(context.Background())
			require.NoError(t, selectWriteTarget(ctx, 1, 11, 21, 0, role))
			require.NoError(t, selectWriteTarget(ctx, 1, 11, 21, 31, role))
			require.NoError(t, selectWriteTarget(ctx, 1, 11, 21, 31, role))
			require.ErrorIs(t, selectWriteTarget(ctx, 1, 11, tc.class, tc.child, role), ErrTokenRevoked)
			require.ErrorIs(t, DedicatedWriteDenial(ctx), ErrTokenRevoked)
			require.EqualValues(t, 21, m.write.class)
			require.EqualValues(t, 31, m.write.student)
		})
	}
}
