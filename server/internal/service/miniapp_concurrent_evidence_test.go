package service_test

import (
	"context"
	"encoding/json"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

func TestPairConcurrentOwnerAndAudit(t *testing.T) {
	for _, tc := range []string{"teacher-teacher", "parent-parent", "teacher-parent", "parent-teacher", "same-garden"} {
		t.Run(tc, func(t *testing.T) {
			h := authharness.New(t)
			k := [2]domain.Kindergarten{pairGarden(t, h), pairGarden(t, h)}
			if tc == "same-garden" {
				k[1] = k[0]
			}
			req := [2]service.PairRegistration{registration(k[0].ID), registration(k[1].ID)}
			switch tc {
			case "teacher-teacher":
				req[1].Teacher.AppID = req[0].Teacher.AppID
			case "parent-parent":
				req[1].Parent.AppID = req[0].Parent.AppID
			case "teacher-parent":
				req[1].Parent.AppID = req[0].Teacher.AppID
			case "parent-teacher":
				req[1].Teacher.AppID = req[0].Parent.AppID
			}
			ops := [2]string{"owner-a", "owner-b"}
			var ready sync.WaitGroup
			ready.Add(2)
			type outcome struct {
				idx int
				err error
			}
			errs := make(chan outcome, 2)
			start := make(chan struct{})
			for i := range k {
				go func() {
					svc := service.NewPairService(h.DB)
					ready.Done()
					<-start
					_, err := svc.Register(context.Background(), k[i].ID, req[i], ops[i])
					errs <- outcome{i, err}
				}()
			}
			ready.Wait()
			close(start)
			first, second := <-errs, <-errs
			if first.err != nil {
				first, second = second, first
			}
			require.NoError(t, first.err)
			require.ErrorIs(t, second.err, service.ErrPairConflict)
			for i, g := range k {
				var logs []domain.PlatformOperationLog
				require.NoError(t, h.DB.Where("kindergarten_id=? AND module=? AND action=? AND operator=?", g.ID, "miniapps", "register", ops[i]).Find(&logs).Error)
				require.Len(t, logs, 1)
				var fields struct {
					Result   string
					Revision uint64
				}
				require.NoError(t, json.Unmarshal([]byte(logs[0].Detail), &fields))
				if i == first.idx {
					require.Equal(t, "success", fields.Result)
					require.EqualValues(t, 1, fields.Revision)
				} else {
					require.Equal(t, "failed", fields.Result)
					require.Zero(t, fields.Revision)
				}
				var pairs []domain.MiniappPair
				var clients []domain.Client
				var ends []domain.MiniappEndpoint
				require.NoError(t, h.DB.Where("kindergarten_id=?", g.ID).Find(&pairs).Error)
				require.NoError(t, h.DB.Unscoped().Where("scope_kind=? AND scope_id=?", domain.ClientScopeKindergarten, g.ID).Find(&clients).Error)
				require.NoError(t, h.DB.Where("kindergarten_id=?", g.ID).Find(&ends).Error)
				if k[first.idx].ID != g.ID {
					require.Empty(t, pairs)
					require.Empty(t, clients)
					require.Empty(t, ends)
					continue
				}
				require.Len(t, pairs, 1)
				require.EqualValues(t, 1, pairs[0].Revision)
				require.False(t, pairs[0].BusinessOpen)
				require.Len(t, clients, 2)
				require.Len(t, ends, 2)
				want := map[string]string{domain.ClientRoleTeacher: req[first.idx].Teacher.AppID, domain.ClientRoleParent: req[first.idx].Parent.AppID}
				byID := map[uint64]string{}
				for _, c := range clients {
					require.Equal(t, want[c.Role], c.AppID)
					delete(want, c.Role)
					byID[c.ID] = c.Role
				}
				require.Empty(t, want)
				for _, e := range ends {
					require.Equal(t, byID[e.ClientID], e.Role)
					delete(byID, e.ClientID)
				}
				require.Empty(t, byID)
			}
		})
	}
}
