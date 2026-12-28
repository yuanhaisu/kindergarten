package repository_test

import (
	"context"
	"database/sql"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/go-sql-driver/mysql"
	"github.com/pressly/goose/v3"
	"github.com/stretchr/testify/require"

	"kindergarten-server/internal/testutil/testdb"
	"kindergarten-server/migrations"
)

func TestDedicatedContactMigrationRetry(t *testing.T) {
	info := testdb.OpenInfo(t)
	if !info.FromEnv {
		t.Skip("migration retry requires an explicit isolated test database")
	}
	cfg, err := mysql.ParseDSN(os.Getenv(testdb.TestDSNEnv))
	require.NoError(t, err)
	cfg.DBName = ""
	admin, err := sql.Open("mysql", cfg.FormatDSN())
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, admin.Close()) })
	// Never reuse or drop an existing schema. Only clean up one created by this run.
	name := fmt.Sprintf("roster_migration_test_%d_%d", os.Getpid(), time.Now().UnixNano())
	_, err = admin.Exec("CREATE DATABASE " + name + " CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci")
	require.NoError(t, err)
	t.Cleanup(func() {
		_, err := admin.Exec("DROP DATABASE " + name)
		require.NoError(t, err)
	})
	cfg.DBName = name
	db, err := sql.Open("mysql", cfg.FormatDSN())
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, db.Close()) })
	ctx := context.Background()
	goose.SetBaseFS(migrations.FS)
	require.NoError(t, goose.SetDialect("mysql"))
	require.NoError(t, goose.UpToContext(ctx, db, ".", 26))
	run := func(stmt string) {
		t.Helper()
		_, err := db.Exec(stmt)
		require.NoError(t, err)
	}
	expect := func(query string, want int) {
		t.Helper()
		var n int
		require.NoError(t, db.QueryRow(query).Scan(&n))
		require.Equal(t, want, n)
	}
	const version = "SELECT version_id FROM goose_db_version WHERE is_applied=1 ORDER BY id DESC LIMIT 1"
	reject := func() {
		t.Helper()
		require.ErrorContains(t, goose.UpToContext(ctx, db, ".", 27), "Incompatible dedicated member revisions")
		expect(version, 26)
	}
	run("CREATE TABLE dedicated_member_revisions (sentinel INT PRIMARY KEY)")
	run("INSERT INTO dedicated_member_revisions VALUES (7)")
	reject()
	expect("SELECT sentinel FROM dedicated_member_revisions", 7)
	run("RENAME TABLE dedicated_member_revisions TO preserved_revision_fixture")

	// Simulate all three DDL statements committing before the version marker.
	source, err := migrations.FS.ReadFile("00027_dedicated_contacts.sql")
	require.NoError(t, err)
	for _, table := range []string{"dedicated_contacts", "dedicated_contact_history", "dedicated_member_revisions"} {
		prefix := "CREATE TABLE IF NOT EXISTS " + table + " ("
		_, ddl, found := strings.Cut(string(source), prefix)
		require.True(t, found)
		stmt, _, found := strings.Cut(ddl, ";")
		require.True(t, found)
		run(prefix + stmt)
	}
	run("INSERT INTO kindergartens(id,name,app_channel) VALUES(701,'fixture','dedicated')")
	run("INSERT INTO users(id,nickname) VALUES(702,'fixture')")
	run("INSERT INTO dedicated_member_revisions(kindergarten_id,role,user_id,auth_version) VALUES(701,'parent',702,11)")
	run("ALTER TABLE dedicated_member_revisions ADD UNIQUE KEY bad_scope (kindergarten_id,role)")
	reject()
	run("ALTER TABLE dedicated_member_revisions DROP INDEX bad_scope")
	run("ALTER TABLE dedicated_member_revisions DROP CHECK chk_dmr_version")
	run("ALTER TABLE dedicated_member_revisions ADD CONSTRAINT chk_dmr_version CHECK (auth_version >= 0)")
	reject()
	run("ALTER TABLE dedicated_member_revisions DROP CHECK chk_dmr_version")
	run("ALTER TABLE dedicated_member_revisions ADD CONSTRAINT chk_dmr_version CHECK (auth_version > 0)")
	run("ALTER TABLE dedicated_member_revisions DROP FOREIGN KEY fk_dmr_user")
	reject()
	run("ALTER TABLE dedicated_member_revisions ADD CONSTRAINT fk_dmr_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT")
	require.NoError(t, goose.UpToContext(ctx, db, ".", 27))
	require.ErrorContains(t, goose.DownToContext(ctx, db, ".", 26), "Contact history and authorization versions require")
	expect(version, 27)
	expect("SELECT auth_version FROM dedicated_member_revisions WHERE kindergarten_id=701 AND role='parent' AND user_id=702", 11)
	expect("SELECT COUNT(*) FROM dedicated_contacts", 0)
	expect("SELECT COUNT(*) FROM dedicated_contact_history", 0)
}
