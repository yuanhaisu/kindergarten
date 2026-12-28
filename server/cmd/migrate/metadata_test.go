package main

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	mysqldrv "github.com/go-sql-driver/mysql"
	"github.com/stretchr/testify/require"
)

// Model MySQL 8's effective SHOW GRANTS output. An empty TRIGGERS view
// alone is indistinguishable from an account without permission to see it.
func TestMigrationMetadataCoverage(t *testing.T) {
	const (
		global = "GRANT SELECT, CREATE, TRIGGER, CREATE ROUTINE ON *.* TO 'synthetic'@'%'"
		schema = "GRANT ALL PRIVILEGES ON `kg_test`.* TO 'synthetic'@'%'"
		file   = "GRANT TRIGGER ON `kg_test`.`files` TO 'synthetic'@'%'"
		role   = "GRANT `role`@`%` TO `synthetic`@`%`"
	)
	for _, tc := range []struct {
		name    string
		current int64
		command string
		grants  []string
		allowed bool
	}{
		{"hidden_trigger", 30, "up-to 31", []string{"GRANT SELECT, ALTER, CREATE ROUTINE ON `kg_test`.* TO 'synthetic'@'%'"}, false},
		{"other_schema", 30, "up", []string{"GRANT TRIGGER ON `other`.* TO 'synthetic'@'%'"}, false},
		{"inactive_role", 30, "up", []string{role}, false},
		{"effective_role", 30, "up", []string{role, "GRANT SELECT, TRIGGER ON `kg_test`.* TO 'synthetic'@'%'"}, true},
		{"global", 25, "up", []string{global}, true},
		{"schema", 25, "up-to 32", []string{schema}, true},
		{"global_restricted", 25, "up", []string{global, "REVOKE TRIGGER ON `kg_test`.* FROM 'synthetic'@'%'"}, false},
		{"file_only", 30, "up-by-one", []string{file}, true},
		{"profile_uncovered", 30, "up", []string{file}, false},
		{"two_table_coverage", 30, "up", []string{file, "GRANT TRIGGER ON `kg_test`.`dedicated_user_profiles` TO 'synthetic'@'%'"}, true},
		{"not_all_pair_tables", 25, "up-to 26", []string{"GRANT TRIGGER ON `kg_test`.`miniapp_pairs` TO 'synthetic'@'%'"}, false},
		{"contacts", 26, "up-to 27", nil, false},
		{"evidence", 27, "up-to 28", nil, false},
		{"bindings", 28, "up-to 29", nil, false},
		{"dispatch", 29, "up-to 30", nil, false},
		{"profile", 31, "up-to 32", nil, false},
		{"column_text", 31, "up", []string{"GRANT SELECT (`ignored, TRIGGER, x`) ON `kg_test`.`dedicated_user_profiles` TO 'synthetic'@'%'"}, false},
		{"mixed_column_grant", 30, "up-to 31", []string{"GRANT UPDATE (`file_url`), TRIGGER ON `kg_test`.`files` TO 'synthetic'@'%'"}, true},
		{"unquoted", 30, "up-by-one", []string{"GRANT UPDATE (file_url), TRIGGER ON kg_test.files TO 'synthetic'@'%'"}, true},
		{"ansi_quotes", 30, "up-by-one", []string{`GRANT UPDATE ("file_url"), TRIGGER ON "kg_test"."files" TO "synthetic"@"%"`}, true},
		{"unquoted_restriction", 31, "up", []string{global, "REVOKE TRIGGER ON kg_test.* FROM 'synthetic'@'%'"}, false},
		{"ansi_restriction", 31, "up", []string{global, `REVOKE TRIGGER ON "kg_test".* FROM "synthetic"@"%"`}, false},
		{"other_restriction", 31, "up", []string{global, "REVOKE TRIGGER ON other.* FROM 'synthetic'@'%'"}, true},
		{"lookalike_schema", 31, "up", []string{"GRANT TRIGGER ON `kg_test (suffix)`.* TO 'synthetic'@'%'"}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			defer func() { _ = db.Close() }()
			mock.ExpectQuery("SELECT .* FROM goose_db_version").WillReturnRows(sqlmock.NewRows([]string{"version"}).AddRow(tc.current))
			mock.ExpectQuery("SELECT DATABASE").WillReturnRows(sqlmock.NewRows([]string{"db", "partial_revokes"}).AddRow("kg_test", true))
			rows := sqlmock.NewRows([]string{"grants"})
			for _, s := range tc.grants {
				rows.AddRow(s)
			}
			mock.ExpectQuery("SHOW GRANTS FOR CURRENT_USER").WillReturnRows(rows)
			args := strings.Fields(tc.command)
			err = checkForwardMetadata(context.Background(), db, args[0], args[1:])
			if tc.allowed {
				require.NoError(t, err)
			} else {
				require.ErrorContains(t, err, "TRIGGER")
				require.NotContains(t, err.Error(), "synthetic")
			}
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}

func TestMigrationMetadataScope(t *testing.T) {
	for _, command := range []string{"status", "version", "dry", "down", "down-to", "redo", "up-to"} {
		require.NoError(t, checkForwardMetadata(context.Background(), nil, command, []string{"25"}))
	}
	for _, tc := range []struct {
		command string
		version int64
	}{
		{"up-by-one", 24}, {"up-to 28", 28}, {"up", 32}, {"up-by-one", 32}, {"up-to 42", 33},
	} {
		db, mock, err := sqlmock.New()
		require.NoError(t, err)
		mock.ExpectQuery("SELECT .* FROM goose_db_version").WillReturnRows(sqlmock.NewRows([]string{"version"}).AddRow(tc.version))
		args := strings.Fields(tc.command)
		require.NoError(t, checkForwardMetadata(context.Background(), db, args[0], args[1:]))
		require.NoError(t, mock.ExpectationsWereMet())
		_ = db.Close()
	}
}

func TestMigrationMetadataUnavailable(t *testing.T) {
	db, mock, err := sqlmock.New()
	require.NoError(t, err)
	defer func() { _ = db.Close() }()
	mock.ExpectQuery("SELECT .* FROM goose_db_version").WillReturnError(&mysqldrv.MySQLError{Number: 1142, Message: "private details"})
	err = checkForwardMetadata(context.Background(), db, "up", nil)
	require.ErrorContains(t, err, "cannot read migration history")
	require.NotContains(t, err.Error(), "private details")
	mock.ExpectQuery("SELECT .* FROM goose_db_version").WillReturnError(&mysqldrv.MySQLError{Number: 1146})
	mock.ExpectQuery("SELECT DATABASE").WillReturnRows(sqlmock.NewRows([]string{"db", "partial_revokes"}).AddRow("kg_test", false))
	mock.ExpectQuery("SHOW GRANTS FOR CURRENT_USER").WillReturnError(errors.New("private details"))
	err = checkForwardMetadata(context.Background(), db, "up", nil)
	require.ErrorContains(t, err, "TRIGGER")
	require.NotContains(t, err.Error(), "private details")
	require.NoError(t, mock.ExpectationsWereMet())
}

func TestMigrationGrantScopeAndReadErrors(t *testing.T) {
	for _, tc := range []struct {
		name        string
		partial     bool
		interrupted bool
		allowed     bool
	}{
		{"escaped_schema", false, false, true},
		{"literal_backslash", true, false, false},
		{"incomplete_grant_list", false, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			defer func() { _ = db.Close() }()
			mock.ExpectQuery("SELECT .* FROM goose_db_version").WillReturnRows(sqlmock.NewRows([]string{"version"}).AddRow(31))
			mock.ExpectQuery("SELECT DATABASE").WillReturnRows(sqlmock.NewRows([]string{"db", "partial_revokes"}).AddRow("kg_test", tc.partial))
			rows := sqlmock.NewRows([]string{"grants"}).AddRow("GRANT TRIGGER ON `kg\\_test`.* TO 'synthetic'@'%'")
			if tc.interrupted {
				rows.AddRow("unreadable").RowError(1, errors.New("private details"))
			}
			mock.ExpectQuery("SHOW GRANTS FOR CURRENT_USER").WillReturnRows(rows)
			err = checkForwardMetadata(context.Background(), db, "up", nil)
			if tc.allowed {
				require.NoError(t, err)
			} else {
				require.ErrorContains(t, err, "TRIGGER")
				require.NotContains(t, err.Error(), "private details")
			}
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}
