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

// Replay only 00030 on a disposable dispatch table and a separate version
// table. Neither the shared queue nor its migration ledger is modified.
func TestDedicatedNoticeDispatchMigrationRetry(t *testing.T) {
	info := testdb.OpenInfo(t)
	if !info.FromEnv {
		t.Skip("requires isolated KDG_TEST_MYSQL_DSN")
	}
	db, err := info.DB.DB()
	require.NoError(t, err)
	const name = "00030_miniapp_notice_dispatches.sql"
	source, err := migrations.FS.ReadFile(name)
	require.NoError(t, err)
	suffix := strings.ReplaceAll(uuid.NewString(), "-", "")[:12]
	table, proc, versions := "dispatch_test_"+suffix, "dispatch_check_"+suffix, "dispatch_versions_"+suffix
	run := func(t *testing.T, q string) {
		t.Helper()
		_, err := db.Exec(q)
		require.NoError(t, err)
	}
	t.Cleanup(func() {
		run(t, "DROP PROCEDURE IF EXISTS "+proc)
		run(t, "DROP TABLE IF EXISTS "+versions)
		run(t, "DROP TABLE IF EXISTS "+table)
	})
	store, err := database.NewStore(database.DialectMySQL, versions)
	require.NoError(t, err)
	sqlText := strings.NewReplacer("kg_check_miniapp_notice_dispatches", proc, "miniapp_notice_dispatches", table).Replace(string(source))
	provider, err := goose.NewProvider("", db, fstest.MapFS{name: &fstest.MapFile{Data: []byte(sqlText)}}, goose.WithStore(store), goose.WithDisableGlobalRegistry(true))
	require.NoError(t, err)
	ctx := context.Background()
	applied, err := provider.Up(ctx)
	require.NoError(t, err)
	require.Len(t, applied, 1)

	insert := "INSERT INTO " + table + " (kindergarten_id,notice_id,actor_id,origin,proof,state,reason,created_at,updated_at) VALUES "
	queued := "(4,5,1,'teacher',REPEAT('a',64),'queued','',NOW(3),NOW(3))"
	run(t, insert+"(4,5,1,'teacher',REPEAT('b',64),'cancelled','replaced',NOW(3),NOW(3)),"+queued)
	history := func(t *testing.T) {
		t.Helper()
		var rows int
		require.NoError(t, db.QueryRow("SELECT COUNT(*) FROM "+table+" WHERE kindergarten_id=4 AND notice_id=5 AND actor_id=1 AND origin='teacher' AND "+
			"((id=1 AND state='cancelled' AND reason='replaced' AND proof=REPEAT('b',64)) OR (id=2 AND state='queued' AND proof=REPEAT('a',64)))").Scan(&rows))
		require.Equal(t, 2, rows)
	}
	_, err = provider.Down(ctx)
	require.ErrorContains(t, err, "Preserve dedicated notice history")
	version, err := provider.GetDBVersion(ctx)
	require.NoError(t, err)
	require.EqualValues(t, 30, version)
	history(t)

	// MySQL can commit the DDL before goose records the version. Every
	// mismatched shape must fail until the operator repairs that same table.
	alter := "ALTER TABLE " + table + " "
	trigger := "dispatch_actor_" + suffix
	check := "dispatch_limit_" + suffix
	fk := "dispatch_fk_" + suffix
	computed := alter + "MODIFY active_notice_id BIGINT UNSIGNED GENERATED ALWAYS AS (IF(state=_ascii'"
	for _, tc := range []struct{ name, conflict, repair string }{
		{"actor_trigger", "CREATE TRIGGER " + trigger + " BEFORE INSERT ON " + table + " FOR EACH ROW SET NEW.actor_id=9", "DROP TRIGGER " + trigger},
		{"actor_default", alter + "ALTER actor_id SET DEFAULT 9", alter + "ALTER actor_id DROP DEFAULT"},
		{"check", alter + "ADD CONSTRAINT " + check + " CHECK (actor_id=1)", alter + "DROP CHECK " + check},
		{"foreign_key", alter + "ADD CONSTRAINT " + fk + " FOREIGN KEY (actor_id) REFERENCES " + table + "(id)", alter + "DROP FOREIGN KEY " + fk},
		{"inactive_unique_index", alter + "ALTER INDEX uq_dispatch_active INVISIBLE", alter + "ALTER INDEX uq_dispatch_active VISIBLE"},
		{"prefix_unique_index", alter + "ADD UNIQUE KEY bad_prefix(proof(1))", alter + "DROP INDEX bad_prefix"},
		{"expression_index", alter + "ADD INDEX bad_expression((actor_id+1))", alter + "DROP INDEX bad_expression"},
		{"wrong_history_index", alter + "DROP INDEX idx_dispatch_history, ADD INDEX idx_dispatch_history(kindergarten_id,notice_id,proof(1))",
			alter + "DROP INDEX idx_dispatch_history, ADD INDEX idx_dispatch_history(kindergarten_id,notice_id,id)"},
		{"different_state_literal", computed + "que ued',notice_id,NULL)) STORED", computed + "queued',notice_id,NULL)) STORED"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			run(t, "DELETE FROM "+versions+" WHERE version_id=30")
			run(t, tc.conflict)
			t.Cleanup(func() {
				run(t, tc.repair)
				// A second conflict must not pass on an earlier residual error.
				if !t.Failed() {
					run(t, "CALL "+proc+"()")
				}
			})
			_, err := provider.Up(ctx)
			require.ErrorContains(t, err, "Dedicated dispatch shape mismatch")
			version, err := provider.GetDBVersion(ctx)
			require.NoError(t, err)
			require.Zero(t, version)
			history(t)
		})
	}
	applied, err = provider.Up(ctx)
	require.NoError(t, err)
	require.Len(t, applied, 1)
	history(t)
	_, err = db.Exec(insert + queued)
	require.ErrorContains(t, err, "uq_dispatch_active")
	applied, err = provider.Up(ctx)
	require.NoError(t, err)
	require.Empty(t, applied)
}
