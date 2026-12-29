package service_test

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"kindergarten-server/internal/domain"
	"kindergarten-server/internal/issuance"
	"kindergarten-server/internal/service"
	"kindergarten-server/internal/testutil/authharness"
)

func (d *delivery) planUpgrade() issuance.Upgrade {
	d.t.Helper()
	a, b := d.receipts["teacher1"], d.receipts["parent1"]
	c, e := d.publish("teacher", "2", "c"), d.publish("parent", "2", "d")
	d.compatible(a, e)
	d.compatible(c, b)
	d.compatible(c, e)
	plan := issuance.Upgrade{KindergartenID: d.kg.ID, Environment: "staging", TeacherBefore: a.BuildSHA256, ParentBefore: b.BuildSHA256, TeacherAfter: c.BuildSHA256, ParentAfter: e.BuildSHA256}
	d.write("upgrade-"+c.BuildSHA256, plan)
	d.write("upgrade-"+e.BuildSHA256, plan)
	return plan
}

func TestPairPinsDualUpgradeAcrossRestarts(t *testing.T) {
	for _, first := range []string{"teacher", "parent"} {
		t.Run(first, func(t *testing.T) {
			d := prepareDelivery(t, authharness.New(t))
			d.open()
			plan := d.planUpgrade()
			second := "parent"
			changed := plan
			changed.TeacherBefore = plan.TeacherAfter
			if first == "parent" {
				second = "teacher"
				changed = plan
				changed.ParentBefore = plan.ParentAfter
			}
			d.must("release", first, "2")
			d.registry = d.restart()
			before := d.refreshDetail()
			// Both files now agree with the intermediate state and the
			// final build, but no longer prove the original four-way rollout.
			for _, id := range []string{plan.TeacherAfter, plan.ParentAfter} {
				d.write("upgrade-"+id, changed)
			}
			require.ErrorIs(t, d.act("release", second, "2"), service.ErrPairConflict)
			require.Equal(t, before, d.refreshDetail())
			for _, id := range []string{plan.TeacherAfter, plan.ParentAfter} {
				d.write("upgrade-"+id, plan)
			}
			d.must("release", second, "2")
			require.Equal(t, "2", d.pair.Teacher.ReleaseVersion)
			require.Equal(t, "2", d.pair.Parent.ReleaseVersion)
			// The completed plan must allow a later genuinely single-sided update.
			next := d.publish("teacher", "3", "e")
			d.compatible(next, d.receipts["parent2"])
			d.write("upgrade-"+next.BuildSHA256, issuance.Upgrade{KindergartenID: d.kg.ID, Environment: "staging", TeacherBefore: plan.TeacherAfter, TeacherAfter: next.BuildSHA256, ParentBefore: plan.ParentAfter, ParentAfter: plan.ParentAfter})
			d.must("release", "teacher", "3")
		})
	}
}

func TestPairChecksFullUpgradeAgainBeforeCommit(t *testing.T) {
	for _, fault := range []string{"compatibility", "plan", "replaced"} {
		t.Run(fault, func(t *testing.T) {
			h := authharness.New(t)
			d := prepareDelivery(t, h)
			d.open()
			plan := d.planUpgrade()
			before := d.refreshDetail()
			removed := false
			const callback = "fixture:withdraw_upgrade"
			require.NoError(t, h.DB.Callback().Create().After("gorm:create").Register(callback, func(tx *gorm.DB) {
				row, ok := tx.Statement.Dest.(*domain.PlatformOperationLog)
				if !ok || removed || row.KindergartenID != d.kg.ID || row.Action != "release/teacher" {
					return
				}
				removed = true
				if fault == "replaced" {
					replacement := plan
					replacement.ParentAfter = plan.ParentBefore
					d.write("upgrade-"+plan.TeacherAfter, replacement)
					return
				}
				name := "compat-" + plan.TeacherBefore + "-" + plan.ParentAfter
				if fault == "plan" {
					name = "upgrade-" + plan.ParentAfter
				}
				require.NoError(t, os.Remove(filepath.Join(d.catalog.Directory, name+".json")))
			}))
			defer func() { _ = h.DB.Callback().Create().Remove(callback) }()
			require.ErrorIs(t, d.act("release", "teacher", "2"), service.ErrPairConflict)
			require.True(t, removed)
			require.Equal(t, before, d.refreshDetail())
			// The same release must be usable once correct evidence is restored.
			d.planUpgrade()
			d.must("release", "teacher", "2")
			d.must("rollback", "teacher", "1")
			d.registry = d.restart()
			plan.TeacherAfter = plan.TeacherBefore
			d.write("upgrade-"+plan.ParentAfter, plan)
			d.must("release", "parent", "2")
		})
	}
}

func TestPairUnopenedReleaseIsExplicitlyUnserved(t *testing.T) {
	h := authharness.New(t)
	d := prepareDelivery(t, h)
	d.must("verify", "teacher", "")
	d.publish("teacher", "1", "a")
	d.publish("teacher", "2", "c")
	const callback = "fixture:unserved_history"
	inserts := 0
	require.NoError(t, h.DB.Callback().Create().Before("gorm:create").Register(callback, func(tx *gorm.DB) {
		if tx.Statement.Table != "miniapp_releases" {
			return
		}
		record, ok := tx.Statement.Dest.(map[string]any)
		require.True(t, ok)
		require.Equal(t, false, record["served"])
		inserts++
	}))
	defer func() { _ = h.DB.Callback().Create().Remove(callback) }()
	d.must("release", "teacher", "1")
	d.must("release", "teacher", "2")
	require.Equal(t, 2, inserts)
	require.Empty(t, d.pair.Teacher.RollbackVersion)
	require.ErrorIs(t, d.act("rollback", "teacher", "1"), service.ErrPairConflict)
}

func TestPairClosedRollbackConsumesTargetWithoutPromotingCandidate(t *testing.T) {
	for _, role := range []string{"teacher", "parent"} {
		t.Run(role, func(t *testing.T) {
			d := prepareDelivery(t, authharness.New(t))
			d.open()
			d.must("close", "", "")

			teacher, parent := d.receipts["teacher1"], d.receipts["parent1"]
			next := d.publish(role, "2", "c")
			plan := issuance.Upgrade{KindergartenID: d.kg.ID, Environment: "staging",
				TeacherBefore: teacher.BuildSHA256, ParentBefore: parent.BuildSHA256}
			if role == "teacher" {
				teacher = next
			} else {
				parent = next
			}
			plan.TeacherAfter, plan.ParentAfter = teacher.BuildSHA256, parent.BuildSHA256
			d.compatible(teacher, parent)
			d.write("upgrade-"+next.BuildSHA256, plan)
			d.must("release", role, "2")
			d.must("rollback", role, "1")
			require.False(t, d.pair.BusinessOpen)
			require.Empty(t, d.pair.Teacher.RollbackVersion)
			require.Empty(t, d.pair.Parent.RollbackVersion)
			require.Equal(t, d.pair, d.refreshDetail())
			_, err := d.live(role)
			require.ErrorIs(t, err, service.ErrPairForbidden)

			d.registry = d.restart()
			d.must("open", "", "")
			for _, side := range []string{"teacher", "parent"} {
				live, err := d.live(side)
				require.NoError(t, err)
				require.Equal(t, "1", live.ReleaseVersion)
			}
			_, err = d.registry.Resolve(context.Background(), d.kg.ID, next.AppID, role, "2")
			require.ErrorIs(t, err, service.ErrPairForbidden)
			require.ErrorIs(t, d.act("rollback", role, "2"), service.ErrPairConflict)
			require.Equal(t, d.pair, d.refreshDetail())
		})
	}
}
