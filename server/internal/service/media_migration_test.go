package service

import (
	"context"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/google/uuid"
	"github.com/pressly/goose/v3"
	"github.com/pressly/goose/v3/database"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/testutil/testdb"
	"kindergarten-server/migrations"
)

// Exercise the embedded migration on a disposable table in the package's
// guarded MySQL schema. Do not touch the real files or goose version table.
func TestDedicatedMediaProvenanceMigration(t *testing.T) {
	info := testdb.OpenInfo(t)
	if !info.FromEnv {
		t.Skip("requires isolated KDG_TEST_MYSQL_DSN")
	}
	db, err := info.DB.DB()
	require.NoError(t, err)
	const name = "00031_file_provenance.sql"
	data, err := migrations.FS.ReadFile(name)
	require.NoError(t, err)
	suffix := strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
	table, proc, versions := "files_test_"+suffix, "media_provenance_test_"+suffix, "media_versions_test_"+suffix
	exec := func(q string) { t.Helper(); _, err := db.Exec(q); require.NoError(t, err) }
	exec("CREATE TABLE " + table + " (id BIGINT UNSIGNED PRIMARY KEY, file_url VARCHAR(512)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4")
	t.Cleanup(func() {
		exec("DROP PROCEDURE IF EXISTS " + proc)
		exec("DROP TABLE IF EXISTS " + versions)
		exec("DROP TABLE " + table)
	})
	exec("INSERT INTO " + table + "(id,file_url) VALUES(1,'legacy'),(2,'legacy')")
	store, err := database.NewStore(database.DialectMySQL, versions)
	require.NoError(t, err)
	sqlText := strings.NewReplacer("kg_add_file_provenance", proc, "'files'", "'"+table+"'", "ALTER TABLE files", "ALTER TABLE "+table).Replace(string(data))
	provider, err := goose.NewProvider("", db, fstest.MapFS{name: &fstest.MapFile{Data: []byte(sqlText)}}, goose.WithStore(store), goose.WithDisableGlobalRegistry(true))
	require.NoError(t, err)
	ctx := context.Background()
	applied, err := provider.Up(ctx)
	require.NoError(t, err)
	require.Len(t, applied, 1)
	var n int
	require.NoError(t, db.QueryRow("SELECT COUNT(*) FROM "+table+" WHERE kindergarten_id IS NULL AND source_role IS NULL AND source_identity_id IS NULL AND source_contact_id IS NULL AND source_member_version IS NULL AND file_url='legacy'").Scan(&n))
	require.Equal(t, 2, n)
	applied, err = provider.Up(ctx)
	require.NoError(t, err)
	require.Empty(t, applied)
	_, err = provider.Down(ctx)
	require.ErrorContains(t, err, "Preserve file provenance")
	version, err := provider.GetDBVersion(ctx)
	require.NoError(t, err)
	require.EqualValues(t, 31, version)
	// Simulate a crash between MySQL DDL and version recording, then
	// pre-existing incompatible storage. Only the disposable copy changes.
	exec("DELETE FROM " + versions + " WHERE version_id=31")
	_, err = provider.Up(ctx)
	require.NoError(t, err)
	exec("DELETE FROM " + versions + " WHERE version_id=31")
	exec("ALTER TABLE " + table + " MODIFY COLUMN source_member_version BIGINT NULL")
	_, err = provider.Up(ctx)
	require.ErrorContains(t, err, "File provenance shape mismatch")
	require.NoError(t, db.QueryRow("SELECT COUNT(*) FROM "+table+" WHERE file_url='legacy'").Scan(&n))
	require.Equal(t, 2, n)
}

func TestDedicatedMediaProfileMigration(t *testing.T) {
	info := testdb.OpenInfo(t)
	if !info.FromEnv {
		t.Skip("requires isolated KDG_TEST_MYSQL_DSN")
	}
	db, err := info.DB.DB()
	require.NoError(t, err)
	const name = "00032_dedicated_user_profiles.sql"
	data, err := migrations.FS.ReadFile(name)
	require.NoError(t, err)
	suffix := strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
	table, proc, versions := "profile_test_"+suffix, "profile_shape_"+suffix, "profile_versions_"+suffix
	exec := func(q string) { t.Helper(); _, err := db.Exec(q); require.NoError(t, err) }
	t.Cleanup(func() {
		exec("DROP PROCEDURE IF EXISTS " + proc)
		exec("DROP TABLE IF EXISTS " + versions)
		exec("DROP TABLE IF EXISTS " + table)
	})
	store, err := database.NewStore(database.DialectMySQL, versions)
	require.NoError(t, err)
	sqlText := strings.NewReplacer("kg_check_dedicated_profiles", proc, "dedicated_user_profiles", table).Replace(string(data))
	provider, err := goose.NewProvider("", db, fstest.MapFS{name: &fstest.MapFile{Data: []byte(sqlText)}}, goose.WithStore(store), goose.WithDisableGlobalRegistry(true))
	require.NoError(t, err)
	ctx := context.Background()
	_, err = provider.Up(ctx)
	require.NoError(t, err)
	var n int
	require.NoError(t, db.QueryRow("SELECT COUNT(*) FROM "+table).Scan(&n))
	require.Zero(t, n)
	exec("INSERT INTO " + table + " VALUES (1,2,'parent',3,4,5,'sample',0,'')")
	_, err = provider.Down(ctx)
	require.ErrorContains(t, err, "Preserve dedicated profiles")
	exec("DELETE FROM " + versions + " WHERE version_id=32")
	_, err = provider.Up(ctx)
	require.NoError(t, err)
	exec("DELETE FROM " + versions + " WHERE version_id=32")
	// Even one extra unique index could redirect ON DUPLICATE KEY UPDATE to another assignment.
	exec("ALTER TABLE " + table + " ADD UNIQUE INDEX uk_wrong(user_id)")
	_, err = provider.Up(ctx)
	require.ErrorContains(t, err, "Dedicated profile shape mismatch")
	require.NoError(t, db.QueryRow("SELECT COUNT(*) FROM "+table+" WHERE nickname='sample'").Scan(&n))
	require.Equal(t, 1, n)
}
