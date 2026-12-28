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
	t.Run("membership preflight", func(t *testing.T) {
		testDedicatedMembershipPreflight(t, db)
	})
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

// TC-DMP-0013. Run the operator's query before any dedicated contact tables exist.
func testDedicatedMembershipPreflight(t *testing.T, db *sql.DB) {
	query, err := os.ReadFile("../../migrations/preflight/dedicated_memberships.sql")
	require.NoError(t, err)
	tx, err := db.Begin()
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, tx.Rollback()) })
	seed := func(stmt string) {
		t.Helper()
		_, err := tx.Exec(stmt)
		require.NoError(t, err)
	}
	check := func(duplicates, mixed int) {
		t.Helper()
		rows, err := tx.Query(string(query))
		require.NoError(t, err)
		defer func() { require.NoError(t, rows.Close()) }()
		columns, err := rows.Columns()
		require.NoError(t, err)
		require.Equal(t, []string{"duplicate_memberships", "mixed_role_users"}, columns)
		require.True(t, rows.Next())
		var gotDuplicates, gotMixed int
		require.NoError(t, rows.Scan(&gotDuplicates, &gotMixed))
		require.Equal(t, duplicates, gotDuplicates)
		require.Equal(t, mixed, gotMixed)
		require.False(t, rows.Next())
		require.False(t, rows.NextResultSet())
		require.NoError(t, rows.Err())
	}
	check(0, 0)
	seed(`INSERT INTO kindergartens(id,name,app_channel) VALUES
		(1,'A','dedicated'),(2,'B','dedicated'),(3,'C','shared')`)
	seed(`INSERT INTO users(id,nickname) VALUES
		(1,'parent'),(2,'teacher'),(3,'shared'),(4,'A parent'),(5,'both channels'),
		(6,'B parent'),(7,'same garden')`)
	seed(`INSERT INTO user_roles(user_id,kindergarten_id,role) VALUES
		(1,1,'parent'),(1,2,'parent'),(2,1,'teacher'),(2,2,'teacher'),
		(3,3,'parent'),(3,3,'teacher')`)
	seed(`INSERT INTO user_roles(user_id,kindergarten_id,role,deleted_at) VALUES
		(1,2,'teacher',NOW()),(3,1,'parent',NOW())`)
	check(0, 0)

	seed("INSERT INTO user_roles(user_id,kindergarten_id,role) VALUES (4,1,'parent'),(4,2,'teacher')")
	check(0, 1)
	seed(`INSERT INTO user_roles(user_id,kindergarten_id,role) VALUES
		(6,2,'parent'),(6,1,'teacher'),(7,1,'parent'),(7,1,'teacher')`)
	check(0, 3)
	// Count an account once even when several of its memberships conflict.
	seed(`INSERT INTO user_roles(user_id,kindergarten_id,role) VALUES
		(4,1,'teacher'),(4,1,'teacher'),(5,2,'teacher'),(5,3,'parent')`)
	check(1, 4)
}
