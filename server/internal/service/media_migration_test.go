package service

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"
)

// Exercise the embedded migration on a disposable table in the package's
// guarded MySQL schema. Do not touch the real files or goose version table.
func TestDedicatedMediaProvenanceMigration(t *testing.T) {
	m := newFileRetry(t)
	ctx := context.Background()
	m.apply(t, 31)
	m.count(t, "SELECT COUNT(*) FROM "+m.table+" WHERE kindergarten_id IS NULL AND source_role IS NULL AND source_identity_id IS NULL AND source_contact_id IS NULL AND source_member_version IS NULL AND file_url='legacy'", 2)
	applied, err := m.provider.Up(ctx)
	require.NoError(t, err)
	require.Empty(t, applied)
	_, err = m.provider.Down(ctx)
	require.ErrorContains(t, err, "Preserve file provenance")
	version, err := m.provider.GetDBVersion(ctx)
	require.NoError(t, err)
	require.EqualValues(t, 31, version)
	// Simulate a crash between MySQL DDL and version recording, then
	// pre-existing incompatible storage. Only the disposable copy changes.
	m.exec(t, "DELETE FROM "+m.versions+" WHERE version_id=31")
	m.apply(t, 31)
	m.exec(t, "DELETE FROM "+m.versions+" WHERE version_id=31")
	m.exec(t, "ALTER TABLE "+m.table+" MODIFY COLUMN source_member_version BIGINT NULL")
	m.reject(t, "File provenance shape mismatch")
	m.count(t, "SELECT COUNT(*) FROM "+m.table+" WHERE file_url='legacy'", 2)
}

func TestDedicatedMediaProfileMigration(t *testing.T) {
	m := newMediaRetry(t, "00032_dedicated_user_profiles.sql", "dedicated_user_profiles", "kg_check_dedicated_profiles")
	ctx := context.Background()
	m.apply(t, 32)
	m.count(t, "SELECT COUNT(*) FROM "+m.table, 0)
	m.exec(t, "INSERT INTO "+m.table+" VALUES (1,2,'parent',3,4,5,'sample',0,'')")
	_, err := m.provider.Down(ctx)
	require.ErrorContains(t, err, "Preserve dedicated profiles")
	version, err := m.provider.GetDBVersion(ctx)
	require.NoError(t, err)
	require.EqualValues(t, 32, version)
	m.exec(t, "DELETE FROM "+m.versions+" WHERE version_id=32")
	m.apply(t, 32)
	m.exec(t, "DELETE FROM "+m.versions+" WHERE version_id=32")
	// Even one extra unique index could redirect ON DUPLICATE KEY UPDATE to another assignment.
	m.exec(t, "ALTER TABLE "+m.table+" ADD UNIQUE INDEX uk_wrong(user_id)")
	m.reject(t, "Dedicated profile shape mismatch")
	m.count(t, "SELECT COUNT(*) FROM "+m.table+" WHERE nickname='sample'", 1)
}
