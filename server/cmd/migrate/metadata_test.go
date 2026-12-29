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

func expectContactTriggers(mock sqlmock.Sqlmock) *sqlmock.ExpectedQuery {
	return mock.ExpectQuery("SELECT EXISTS.*information_schema.triggers.*event_object_schema=DATABASE.+event_object_table IN").
		WithArgs("dedicated_contacts", "dedicated_contact_history", "dedicated_member_revisions")
}

const listHistory = "(?i)SELECT version_id, is_applied from goose_db_version ORDER BY id DESC"

func atVersion(mock sqlmock.Sqlmock, current int64) {
	mock.ExpectQuery(listHistory).WillReturnRows(sqlmock.NewRows([]string{"version_id", "is_applied"}).AddRow(current, true))
}

func TestMigration27AmbiguousHistory(t *testing.T) {
	for _, tc := range []struct {
		command string
		history *sqlmock.Rows
		block   bool
	}{
		{"up-to 27", sqlmock.NewRows([]string{"id", "applied"}).AddRow(27, false).AddRow(26, true), true},
		{"up-by-one", sqlmock.NewRows([]string{"id", "applied"}).AddRow(27, false).AddRow(27, true).AddRow(26, true), true},
		{"up", sqlmock.NewRows([]string{"id", "applied"}).AddRow(26, true).AddRow(27, true), true},
		{"up-to 26", sqlmock.NewRows([]string{"id", "applied"}).AddRow(27, false).AddRow(26, true), false},
		{"up-to 27", sqlmock.NewRows([]string{"id", "applied"}).AddRow(27, true).AddRow(27, false).AddRow(26, true), false},
	} {
		t.Run(tc.command, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			defer func() { _ = db.Close() }()
			mock.ExpectQuery(listHistory).WillReturnRows(tc.history)
			args := strings.Fields(tc.command)
			err = checkForwardMetadata(context.Background(), db, args[0], args[1:])
			if tc.block {
				require.ErrorContains(t, err, "inconsistent migration history")
			} else {
				require.NoError(t, err)
			}
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}

func TestMigration27ContactTriggerPreflight(t *testing.T) {
	for _, tc := range []struct {
		command string
		current int64
		found   bool
		broken  bool
	}{
		{"up", 25, true, false},
		{"up-to 27", 26, true, false},
		{"up-by-one", 26, true, false},
		{"up-to 27", 26, false, true},
		{"up-to 27", 26, false, false},
	} {
		t.Run(tc.command, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			defer func() { _ = db.Close() }()
			atVersion(mock, tc.current)
			mock.ExpectQuery("SELECT DATABASE").WillReturnRows(sqlmock.NewRows([]string{"db", "partial_revokes", "account"}).AddRow("kg_test", false, "synthetic@%"))
			mock.ExpectQuery("SHOW GRANTS FOR CURRENT_USER").WillReturnRows(sqlmock.NewRows([]string{"grant"}).
				AddRow("GRANT TRIGGER ON `kg_test`.* TO 'synthetic'@'%'"))
			q := expectContactTriggers(mock)
			if tc.broken {
				q.WillReturnError(errors.New("private details"))
			} else {
				q.WillReturnRows(sqlmock.NewRows([]string{"found"}).AddRow(tc.found))
			}
			args := strings.Fields(tc.command)
			err = checkForwardMetadata(context.Background(), db, args[0], args[1:])
			if tc.found || tc.broken {
				require.ErrorContains(t, err, "migration 27")
				require.NotContains(t, err.Error(), "private details")
			} else {
				require.NoError(t, err)
			}
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}

// Model MySQL 8's effective SHOW GRANTS output. An empty TRIGGERS view
// alone is indistinguishable from an account without permission to see it.
func TestMigrationMetadataCoverage(t *testing.T) {
	const (
		global   = "GRANT SELECT, CREATE, TRIGGER, CREATE ROUTINE ON *.* TO 'synthetic'@'%'"
		schema   = "GRANT ALL PRIVILEGES ON `kg_test`.* TO 'synthetic'@'%'"
		verify   = "GRANT TRIGGER ON `kg_test`.`miniapp_verifications` TO 'synthetic'@'%'"
		release  = "GRANT TRIGGER ON `kg_test`.`miniapp_releases` TO 'synthetic'@'%'"
		binding  = "GRANT TRIGGER ON `kg_test`.`miniapp_bindings` TO 'synthetic'@'%'"
		consent  = "GRANT TRIGGER ON `kg_test`.`miniapp_consents` TO 'synthetic'@'%'"
		dispatch = "GRANT TRIGGER ON `kg_test`.`miniapp_notice_dispatches` TO 'synthetic'@'%'"
		file     = "GRANT TRIGGER ON `kg_test`.`files` TO 'synthetic'@'%'"
		profile  = "GRANT TRIGGER ON `kg_test`.`dedicated_user_profiles` TO 'synthetic'@'%'"
		role     = "GRANT `role`@`%` TO `synthetic`@`%`"
	)
	for _, tc := range []struct {
		name    string
		current int64
		command string
		grants  []string
		allowed bool
	}{
		{"hidden_trigger", 27, "up-to 28", []string{"GRANT SELECT, ALTER, CREATE ROUTINE ON `kg_test`.* TO 'synthetic'@'%'"}, false},
		{"other_schema", 27, "up", []string{"GRANT TRIGGER ON `other`.* TO 'synthetic'@'%'"}, false},
		{"inactive_role", 27, "up", []string{role}, false},
		{"effective_role", 27, "up", []string{role, "GRANT SELECT, TRIGGER ON `kg_test`.* TO 'synthetic'@'%'"}, true},
		{"global", 25, "up", []string{global}, true},
		{"schema", 25, "up-to 32", []string{schema}, true},
		{"global_restricted", 25, "up", []string{global, "REVOKE TRIGGER ON `kg_test`.* FROM 'synthetic'@'%'"}, false},
		{"latest_by_one", 27, "up-by-one", []string{verify, release}, true},
		{"release_uncovered", 27, "up-to 28", []string{verify}, false},
		{"two_table_coverage", 27, "up-to 28", []string{verify, release}, true},
		{"not_all_pair_tables", 25, "up-to 26", []string{"GRANT TRIGGER ON `kg_test`.`miniapp_pairs` TO 'synthetic'@'%'"}, false},
		{"contacts", 26, "up-to 27", nil, false},
		{"evidence", 27, "up-to 28", nil, false},
		{"column_text", 27, "up-to 28", []string{verify, "GRANT SELECT (`ignored, TRIGGER, x`) ON `kg_test`.`miniapp_releases` TO 'synthetic'@'%'"}, false},
		{"mixed_column_grant", 27, "up-to 28", []string{release, "GRANT UPDATE (`fingerprint`), TRIGGER ON `kg_test`.`miniapp_verifications` TO 'synthetic'@'%'"}, true},
		{"unquoted", 27, "up-by-one", []string{release, "GRANT UPDATE (fingerprint), TRIGGER ON kg_test.miniapp_verifications TO 'synthetic'@'%'"}, true},
		{"ansi_quotes", 27, "up-by-one", []string{release, `GRANT UPDATE ("fingerprint"), TRIGGER ON "kg_test"."miniapp_verifications" TO "synthetic"@"%"`}, true},
		{"unquoted_restriction", 27, "up", []string{global, "REVOKE TRIGGER ON kg_test.* FROM 'synthetic'@'%'"}, false},
		{"ansi_restriction", 27, "up", []string{global, `REVOKE TRIGGER ON "kg_test".* FROM "synthetic"@"%"`}, false},
		{"other_restriction", 27, "up", []string{global, "REVOKE TRIGGER ON other.* FROM 'synthetic'@'%'"}, true},
		{"lookalike_schema", 27, "up", []string{"GRANT TRIGGER ON `kg_test (suffix)`.* TO 'synthetic'@'%'"}, false},
		{"bindings", 28, "up-to 29", nil, false},
		{"binding_only", 28, "up-to 29", []string{binding}, false},
		{"consent_only", 28, "up-to 29", []string{consent}, false},
		{"binding_scope", 28, "up-by-one", []string{binding, consent}, true},
		{"dispatch", 29, "up-to 30", nil, false},
		{"dispatch_only", 29, "up-by-one", []string{dispatch}, true},
		{"dispatch_uncovered", 28, "up-to 30", []string{binding, consent}, false},
		{"media_hidden_trigger", 30, "up-to 31", []string{"GRANT SELECT, ALTER, CREATE ROUTINE ON `kg_test`.* TO 'synthetic'@'%'"}, false},
		{"media_other_schema", 30, "up", []string{"GRANT TRIGGER ON `other`.* TO 'synthetic'@'%'"}, false},
		{"media_inactive_role", 30, "up", []string{role}, false},
		{"media_effective_role", 30, "up", []string{role, "GRANT SELECT, TRIGGER ON `kg_test`.* TO 'synthetic'@'%'"}, true},
		{"file_only", 30, "up-by-one", []string{file}, true},
		{"profile_uncovered", 30, "up", []string{file}, false},
		{"media_coverage", 30, "up", []string{file, profile}, true},
		{"profile", 31, "up-to 32", nil, false},
		{"media_column_text", 31, "up", []string{"GRANT SELECT (`ignored, TRIGGER, x`) ON `kg_test`.`dedicated_user_profiles` TO 'synthetic'@'%'"}, false},
		{"media_mixed_column_grant", 30, "up-to 31", []string{"GRANT UPDATE (`file_url`), TRIGGER ON `kg_test`.`files` TO 'synthetic'@'%'"}, true},
		{"media_unquoted", 30, "up-by-one", []string{"GRANT UPDATE (file_url), TRIGGER ON kg_test.files TO 'synthetic'@'%'"}, true},
		{"media_ansi_quotes", 30, "up-by-one", []string{`GRANT UPDATE ("file_url"), TRIGGER ON "kg_test"."files" TO "synthetic"@"%"`}, true},
		{"media_unquoted_restriction", 31, "up", []string{global, "REVOKE TRIGGER ON kg_test.* FROM 'synthetic'@'%'"}, false},
		{"media_ansi_restriction", 31, "up", []string{global, `REVOKE TRIGGER ON "kg_test".* FROM "synthetic"@"%"`}, false},
		{"media_other_restriction", 31, "up", []string{global, "REVOKE TRIGGER ON other.* FROM 'synthetic'@'%'"}, true},
		{"media_lookalike_schema", 31, "up", []string{"GRANT TRIGGER ON `kg_test (suffix)`.* TO 'synthetic'@'%'"}, false},
		{"no_future_tables", 31, "up-to 99", []string{profile}, true},
		{"only_next_pair", 25, "up-by-one", []string{"GRANT TRIGGER ON `kg_test`.`miniapp_pairs` TO 'synthetic'@'%'", "GRANT TRIGGER ON `kg_test`.`miniapp_endpoints` TO 'synthetic'@'%'"}, true},
		{"contacts_incomplete", 26, "up-to 27", []string{"GRANT TRIGGER ON `kg_test`.`dedicated_contacts` TO 'synthetic'@'%'", "GRANT TRIGGER ON `kg_test`.`dedicated_contact_history` TO 'synthetic'@'%'"}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			defer func() { _ = db.Close() }()
			atVersion(mock, tc.current)
			mock.ExpectQuery("SELECT DATABASE").WillReturnRows(sqlmock.NewRows([]string{"db", "partial_revokes", "account"}).AddRow("kg_test", true, "synthetic@%"))
			rows := sqlmock.NewRows([]string{"grants"})
			for _, s := range tc.grants {
				rows.AddRow(s)
			}
			mock.ExpectQuery("SHOW GRANTS FOR CURRENT_USER").WillReturnRows(rows)
			if tc.allowed && tc.current < 27 && tc.command != "up-by-one" {
				expectContactTriggers(mock).WillReturnRows(sqlmock.NewRows([]string{"found"}).AddRow(false))
			}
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
		{"up-by-one", 24}, {"up-to 28", 28}, {"up-to 29", 29}, {"up-to 30", 30}, {"up-to 31", 31}, {"up-to 32", 32},
		{"up", 32}, {"up-by-one", 32}, {"up-to 99", 32}, {"up-to 42", 33},
	} {
		db, mock, err := sqlmock.New()
		require.NoError(t, err)
		atVersion(mock, tc.version)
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
	mock.ExpectQuery(listHistory).WillReturnError(&mysqldrv.MySQLError{Number: 1142, Message: "private details"})
	err = checkForwardMetadata(context.Background(), db, "up", nil)
	require.ErrorContains(t, err, "cannot read migration history")
	require.NotContains(t, err.Error(), "private details")
	mock.ExpectQuery(listHistory).WillReturnError(&mysqldrv.MySQLError{Number: 1146})
	mock.ExpectQuery("SELECT DATABASE").WillReturnRows(sqlmock.NewRows([]string{"db", "partial_revokes", "account"}).AddRow("kg_test", false, "synthetic@%"))
	mock.ExpectQuery("SHOW GRANTS FOR CURRENT_USER").WillReturnError(errors.New("private details"))
	err = checkForwardMetadata(context.Background(), db, "up", nil)
	require.ErrorContains(t, err, "TRIGGER")
	require.NotContains(t, err.Error(), "private details")
	require.NoError(t, mock.ExpectationsWereMet())
}

func TestMigrationGrantScopeAndReadErrors(t *testing.T) {
	for _, tc := range []struct {
		name        string
		current     int64
		partial     bool
		interrupted bool
		allowed     bool
	}{
		{"escaped_schema", 27, false, false, true},
		{"literal_backslash", 27, true, false, false},
		{"incomplete_grant_list", 27, false, true, false},
		{"media_escaped_schema", 31, false, false, true},
		{"media_literal_backslash", 31, true, false, false},
		{"media_incomplete_grant_list", 31, false, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			defer func() { _ = db.Close() }()
			atVersion(mock, tc.current)
			mock.ExpectQuery("SELECT DATABASE").WillReturnRows(sqlmock.NewRows([]string{"db", "partial_revokes", "account"}).AddRow("kg_test", tc.partial, "synthetic@%"))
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

func TestMigrationOverlappingSchemaGrants(t *testing.T) {
	const (
		exact        = "GRANT SELECT, ALTER ON `kg\\_test`.* TO 'synthetic'@'%'"
		pattern      = "GRANT TRIGGER ON `kg_test`.* TO 'synthetic'@'%'"
		otherPattern = "GRANT SELECT ON `kg%test`.* TO 'synthetic'@'%'"
		full         = "GRANT SELECT, TRIGGER ON `kg\\_test`.* TO 'synthetic'@'%'"
		table        = "GRANT TRIGGER ON `kg_test`.`miniapp_releases` TO 'synthetic'@'%'"
		global       = "GRANT SELECT, TRIGGER ON *.* TO 'synthetic'@'%'"
	)
	for _, tc := range []struct {
		name    string
		partial bool
		grants  []string
		allow   bool
	}{
		{"escaped_scope_shadows_pattern", false, []string{exact, pattern}, false},
		{"order_is_not_proof", false, []string{pattern, exact}, false},
		{"overlapping_patterns", false, []string{otherPattern, pattern}, false},
		{"hidden_among_roles", false, []string{pattern, "GRANT `member`@`%` TO `synthetic`@`%`", exact}, false},
		{"unknown_pattern_format", false, []string{pattern, "GRANT SELECT ON kg%.* TO 'synthetic'@'%'"}, false},
		{"literal_with_partial_revokes", true, []string{exact, pattern}, true},
		{"all_candidates_authorized", false, []string{full, pattern}, true},
		{"unrelated_database", false, []string{"GRANT SELECT ON `other_schema`.* TO 'synthetic'@'%'", pattern}, true},
		{"independent_table_authority", false, []string{exact, pattern, table}, true},
		{"independent_global_authority", false, []string{global, exact, pattern}, true},
		{"global_with_restriction", true, []string{global, "REVOKE TRIGGER ON `kg_test`.* FROM 'synthetic'@'%'"}, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			defer func() { _ = db.Close() }()
			mock.ExpectQuery("SELECT DATABASE").WillReturnRows(sqlmock.NewRows([]string{"db", "partial_revokes", "account"}).AddRow("kg_test", tc.partial, "synthetic@%"))
			rows := sqlmock.NewRows([]string{"grants"})
			for _, grant := range tc.grants {
				rows.AddRow(grant)
			}
			mock.ExpectQuery("SHOW GRANTS FOR CURRENT_USER").WillReturnRows(rows)
			err = requireTriggerVisibility(context.Background(), db, []string{"miniapp_releases"})
			if tc.allow {
				require.NoError(t, err)
			} else {
				require.ErrorContains(t, err, "cannot confirm TRIGGER")
				require.NotContains(t, err.Error(), "synthetic")
			}
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}

func TestMigrationGrantHostScope(t *testing.T) {
	for _, tc := range []struct {
		name, account string
		allow         bool
	}{
		{"named_default", "synthetic@%", true},
		{"local", "synthetic@localhost", true},
		{"ipv4", "synthetic@192.0.2.12", true},
		{"ipv6", "synthetic@2001:db8::1", true},
		{"exact_host", "synthetic@db.example.invalid", true},
		{"overlapping_host", "synthetic@192.%", false},
		{"other_wildcard", "synthetic@192.%.%.%", false},
		{"single_wildcard", "synthetic@host_1", false},
		{"network", "synthetic@192.0.2.0/24", false},
		{"escaped_host", "synthetic@host\\_", false},
		{"anonymous", "@localhost", false},
		{"empty", "synthetic@", false},
		{"missing_user", "%", false},
		{"ambiguous", "synthetic@x@%", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			defer func() { _ = db.Close() }()
			mock.ExpectQuery("SELECT DATABASE.*CURRENT_USER").WillReturnRows(
				sqlmock.NewRows([]string{"db", "partial_revokes", "account"}).AddRow("kg_test", false, tc.account))
			if tc.allow {
				mock.ExpectQuery("SHOW GRANTS FOR CURRENT_USER").WillReturnRows(
					sqlmock.NewRows([]string{"grant"}).AddRow("GRANT TRIGGER ON `kg_test`.* TO 'synthetic'@'%'"))
			}
			err = requireTriggerVisibility(context.Background(), db, []string{"dedicated_contacts"})
			if tc.allow {
				require.NoError(t, err)
			} else {
				require.ErrorContains(t, err, "cannot confirm TRIGGER")
				require.NotContains(t, err.Error(), "synthetic")
			}
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}
