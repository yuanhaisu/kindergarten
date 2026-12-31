package main

import (
	"context"
	"database/sql/driver"
	"errors"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	mysqldrv "github.com/go-sql-driver/mysql"
	"github.com/stretchr/testify/require"
)

func TestVerifiedStepRequiresNextVersionAndExactHistory(t *testing.T) {
	for _, tc := range []struct {
		name                 string
		version, target, gap int
		want                 string
	}{
		{"initial ledger cannot enter upgrade", 0, 24, -1, "next migration"},
		{"legacy skip", 23, 25, -1, "next migration"},
		{"legacy replay", 24, 24, -1, "next migration"},
		{"legacy rollback", 25, 24, -1, "next migration"},
		{"dedicated skip", 25, 32, -1, "next migration"},
		{"missing earlier step", 31, 32, 29, "inconsistent migration history"},
		{"first privacy step", 23, 24, -1, ""},
		{"second privacy step", 24, 25, -1, ""},
		{"registry", 25, 26, -1, ""},
		{"contacts", 26, 27, -1, ""},
		{"last step", 31, 32, -1, ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			t.Cleanup(func() { _ = db.Close() })
			mock.ExpectQuery(listHistory).WillReturnRows(deploymentHistory(tc.version, tc.gap))
			if tc.want == "" {
				expectDeploymentGrants(mock, schemaTriggerGrant)
				expectLedgerShape(mock, true)
				if tc.target == 27 {
					expectContactTriggers(mock).WillReturnRows(sqlmock.NewRows([]string{"found"}).AddRow(false))
				}
			}
			err = checkVerifiedStep(context.Background(), db, int64(tc.target))
			if tc.want != "" {
				require.ErrorContains(t, err, tc.want)
			} else {
				require.NoError(t, err)
			}
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}

func TestVerifiedStepRequiresLedgerAndTargetVisibility(t *testing.T) {
	for _, tc := range []struct {
		name  string
		grant string
		valid bool
		want  string
	}{
		{"missing ledger access", "GRANT TRIGGER ON `kg_test`.`miniapp_pairs` TO 'synthetic'@'%'", true, "TRIGGER"},
		{"only ledger access", "GRANT TRIGGER ON `kg_test`.`goose_db_version` TO 'synthetic'@'%'", true, "TRIGGER"},
		{"invalid ledger", schemaTriggerGrant, false, "invalid migration ledger"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			t.Cleanup(func() { _ = db.Close() })
			mock.ExpectQuery(listHistory).WillReturnRows(deploymentHistory(25, -1))
			expectDeploymentGrants(mock, tc.grant)
			if !tc.valid {
				expectLedgerShape(mock, false)
			}
			require.ErrorContains(t, checkVerifiedStep(context.Background(), db, 26), tc.want)
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}

func TestDeployUpRequiresStagedUpgradeForExistingVersion25(t *testing.T) {
	db, mock, err := sqlmock.New()
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	mock.ExpectQuery(listHistory).WillReturnRows(deploymentHistory(25, -1))

	err = checkForwardMetadata(context.Background(), db, "deploy-up", nil)
	require.ErrorContains(t, err, "up-to")
	require.NoError(t, mock.ExpectationsWereMet())
}

func TestDeployUpRejectsInvalidHistory(t *testing.T) {
	for _, tc := range []struct {
		name    string
		history *sqlmock.Rows
		want    string
	}{
		{"empty ledger", deploymentHistory(-1, -1), "inconsistent migration history"},
		{"ledger without zero", deploymentHistory(32, 0), "inconsistent migration history"},
		{"ledger with gap", deploymentHistory(32, 27), "inconsistent migration history"},
		{"duplicate version", deploymentHistory(32, -1).AddRow(0, true), "inconsistent migration history"},
		{"unapplied record", sqlmock.NewRows([]string{"version_id", "is_applied"}).AddRow(32, false).AddRow(0, true), "inconsistent migration history"},
		{"higher than released version", sqlmock.NewRows([]string{"version_id", "is_applied"}).AddRow(999999999, true).AddRow(0, true), "newer than this release"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			t.Cleanup(func() { _ = db.Close() })
			mock.ExpectQuery(listHistory).WillReturnRows(tc.history)

			err = checkForwardMetadata(context.Background(), db, "deploy-up", nil)
			require.ErrorContains(t, err, tc.want)
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}

func TestDeployUpHistoryQueryFailureStops(t *testing.T) {
	db, mock, err := sqlmock.New()
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	mock.ExpectQuery(listHistory).WillReturnError(errors.New("private details"))

	err = checkForwardMetadata(context.Background(), db, "deploy-up", nil)
	require.ErrorContains(t, err, "cannot read migration history")
	require.NotContains(t, err.Error(), "private details")
	require.NoError(t, mock.ExpectationsWereMet())
}

func expectLedgerShape(mock sqlmock.Sqlmock, ok bool) {
	mock.ExpectQuery(`(?i)SELECT .*information_schema\.tables.*table_type='BASE TABLE' AND engine='InnoDB'.*information_schema\.columns.*information_schema\.statistics.*information_schema\.triggers`).
		WillReturnRows(sqlmock.NewRows([]string{"valid"}).AddRow(ok))
}

func TestDeployUpRejectsMalformedCurrentLedger(t *testing.T) {
	db, mock, err := sqlmock.New()
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	mock.ExpectQuery(listHistory).WillReturnRows(deploymentHistory(32, -1))
	expectDeploymentGrants(mock, schemaTriggerGrant)
	expectLedgerShape(mock, false)
	err = checkForwardMetadata(context.Background(), db, "deploy-up", nil)
	require.ErrorContains(t, err, "invalid migration ledger")
	require.NoError(t, mock.ExpectationsWereMet())
}

func TestDeployUpRejectsInvisibleCurrentLedgerTriggers(t *testing.T) {
	db, mock, err := sqlmock.New()
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	mock.ExpectQuery(listHistory).WillReturnRows(deploymentHistory(32, -1))
	expectDeploymentGrants(mock, "GRANT SELECT ON `kg_test`.* TO 'synthetic'@'%'")
	err = checkForwardMetadata(context.Background(), db, "deploy-up", nil)
	require.ErrorContains(t, err, "TRIGGER")
	require.NoError(t, mock.ExpectationsWereMet())
}

const schemaTriggerGrant = "GRANT TRIGGER ON `kg_test`.* TO 'synthetic'@'%'"

var requiredDeployedTables = []string{
	"kindergartens", "users", "clients", "user_identities", "teacher_invitations", "operation_logs",
	"miniapp_pairs", "miniapp_endpoints", "dedicated_contacts", "dedicated_contact_history",
	"dedicated_member_revisions", "miniapp_verifications", "miniapp_releases", "miniapp_bindings",
	"miniapp_consents", "miniapp_notice_dispatches", "files", "dedicated_user_profiles",
}

func deployedTableArgs() []driver.Value {
	args := make([]driver.Value, len(requiredDeployedTables))
	for i, table := range requiredDeployedTables {
		args[i] = table
	}
	return args
}

func expectDeployedTriggers(mock sqlmock.Sqlmock) *sqlmock.ExpectedQuery {
	return mock.ExpectQuery(`(?i)SELECT EXISTS \(SELECT 1 FROM information_schema\.triggers.*event_object_table IN`).WithArgs(deployedTableArgs()...)
}

func expectDeployedTables(mock sqlmock.Sqlmock) *sqlmock.ExpectedQuery {
	return mock.ExpectQuery(`(?i)SELECT .*information_schema\.tables.*table_type='BASE TABLE' AND engine='InnoDB' AND BINARY table_name IN.*information_schema\.columns.*dedicated_user_profiles`).
		WithArgs(append(deployedTableArgs(), len(requiredDeployedTables))...)
}

func TestDeployUpRejectsUnexpectedDeployedTriggers(t *testing.T) {
	for _, tc := range []struct {
		name, want string
		readErr    error
	}{
		{"unexpected trigger", "unexpected trigger on a required table", nil},
		{"unreadable triggers", "cannot inspect triggers on required tables", errors.New("private details")},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			t.Cleanup(func() { _ = db.Close() })
			mock.ExpectQuery(listHistory).WillReturnRows(deploymentHistory(32, -1))
			expectDeploymentGrants(mock, schemaTriggerGrant)
			expectLedgerShape(mock, true)
			triggers := expectDeployedTriggers(mock)
			if tc.readErr != nil {
				triggers.WillReturnError(tc.readErr)
			} else {
				triggers.WillReturnRows(sqlmock.NewRows([]string{"found"}).AddRow(true))
			}

			err = checkForwardMetadata(context.Background(), db, "deploy-up", nil)
			require.ErrorContains(t, err, tc.want)
			require.NotContains(t, err.Error(), "private details")
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}

func TestDeployUpRequiresTriggerVisibilityOnAllDeployedTables(t *testing.T) {
	for _, tc := range []struct {
		name, omitted string
	}{
		{"complete table grants", ""},
		{"missing dedicated table grant", "miniapp_bindings"},
		{"missing identity table grant", "user_identities"},
		{"missing invitation table grant", "teacher_invitations"},
		{"missing audit table grant", "operation_logs"},
		{"missing ledger grant", "goose_db_version"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			t.Cleanup(func() { _ = db.Close() })
			mock.ExpectQuery(listHistory).WillReturnRows(deploymentHistory(32, -1))
			var grants []string
			for _, table := range append([]string{"goose_db_version"}, requiredDeployedTables...) {
				if table != tc.omitted {
					grants = append(grants, "GRANT TRIGGER ON `kg_test`.`"+table+"` TO 'synthetic'@'%'")
				}
			}
			expectDeploymentGrants(mock, grants...)
			if tc.omitted == "" {
				expectLedgerShape(mock, true)
				expectDeployedTriggers(mock).WillReturnRows(sqlmock.NewRows([]string{"found"}).AddRow(false))
				expectDeployedTables(mock).WillReturnRows(sqlmock.NewRows([]string{"compatible"}).AddRow(true))
				mock.ExpectQuery(dedicatedColumnsQuery).WillReturnRows(sqlmock.NewRows([]string{"compatible"}).AddRow(true))
				mock.ExpectQuery(dedicatedIndexesQuery).WillReturnRows(publishedIndexRows()).RowsWillBeClosed()
				mock.ExpectQuery(generatedKeyQuery).WillReturnRows(generatedKeyRows(queueKey, contactKey, loginKey)).RowsWillBeClosed()
			}

			err = checkForwardMetadata(context.Background(), db, "deploy-up", nil)
			if tc.omitted == "" {
				require.NoError(t, err)
			} else {
				require.ErrorContains(t, err, "cannot confirm TRIGGER privilege")
			}
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}

const initialSettingsQuery = `(?i)SELECT @@GLOBAL\.log_bin, @@GLOBAL\.log_bin_trust_function_creators, @@SESSION\.default_storage_engine = 'InnoDB'`

func TestDeployUpInitialDatabasePolicy(t *testing.T) {
	const grant = "GRANT ALL PRIVILEGES ON `kg_test`.* TO 'synthetic'@'%'"
	const global = "GRANT SELECT, CREATE ROUTINE, EVENT, TRIGGER, SUPER ON *.* TO 'synthetic'@'%'"
	for _, tc := range []struct {
		name   string
		grant  string
		log    bool
		trust  bool
		innodb bool
		want   string
	}{
		{"schema grants cannot bypass binary log policy", grant, true, false, true, "binary logging"},
		{"trigger creation permitted by server", grant, true, true, true, ""},
		{"binary logging disabled", grant, false, false, true, ""},
		{"global authority already present", global, true, false, true, ""},
		{"default engine would create a non-InnoDB ledger", grant, true, true, false, "requires InnoDB"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			t.Cleanup(func() { _ = db.Close() })
			mock.ExpectQuery(listHistory).WillReturnError(&mysqldrv.MySQLError{Number: 1146})
			expectDeploymentGrants(mock, tc.grant)
			mock.ExpectQuery("(?i)SELECT .*information_schema.tables.*information_schema.routines.*information_schema.events").
				WillReturnRows(sqlmock.NewRows([]string{"empty"}).AddRow(true))
			mock.ExpectQuery(initialSettingsQuery).
				WillReturnRows(sqlmock.NewRows([]string{"binary", "trust", "innodb"}).AddRow(tc.log, tc.trust, tc.innodb))
			if tc.want == "" {
				expectDeploymentGrants(mock, tc.grant)
				expectContactTriggers(mock).WillReturnRows(sqlmock.NewRows([]string{"found"}).AddRow(false))
			}
			err = checkForwardMetadata(context.Background(), db, "deploy-up", nil)
			if tc.want == "" {
				require.NoError(t, err)
			} else {
				require.ErrorContains(t, err, tc.want)
			}
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}

func TestDeployUpRequiresDeployedSchemaAtVersion32(t *testing.T) {
	for _, tc := range []struct {
		name string
		ok   bool
		err  error
		want string
	}{
		{"compatible schema", true, nil, ""},
		{"missing required InnoDB base table", false, nil, "required database structure"},
		{"unreadable schema", false, errors.New("private details"), "cannot inspect database structure"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			t.Cleanup(func() { _ = db.Close() })
			mock.ExpectQuery(listHistory).WillReturnRows(deploymentHistory(32, -1))
			expectDeploymentGrants(mock, schemaTriggerGrant)
			expectLedgerShape(mock, true)
			expectDeployedTriggers(mock).WillReturnRows(sqlmock.NewRows([]string{"found"}).AddRow(false))
			query := expectDeployedTables(mock)
			if tc.err != nil {
				query.WillReturnError(tc.err)
			} else {
				query.WillReturnRows(sqlmock.NewRows([]string{"compatible"}).AddRow(tc.ok))
			}
			if tc.want == "" {
				mock.ExpectQuery(dedicatedColumnsQuery).
					WillReturnRows(sqlmock.NewRows([]string{"compatible"}).AddRow(true))
				mock.ExpectQuery(dedicatedIndexesQuery).WillReturnRows(publishedIndexRows()).RowsWillBeClosed()
				mock.ExpectQuery(generatedKeyQuery).WillReturnRows(generatedKeyRows(queueKey, contactKey, loginKey)).RowsWillBeClosed()
			}

			err = checkForwardMetadata(context.Background(), db, "deploy-up", nil)
			if tc.want == "" {
				require.NoError(t, err)
			} else {
				require.ErrorContains(t, err, tc.want)
				require.NotContains(t, err.Error(), "private details")
			}
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}

func TestDeployUpEmptyDatabase(t *testing.T) {
	const dbGrant = "GRANT SELECT, CREATE ROUTINE, EVENT, TRIGGER ON `kg_test`.* TO 'synthetic'@'%'"
	for _, tc := range []struct {
		name        string
		ledger      bool
		grant       string
		empty       bool
		inventoryOK bool
		validLedger bool
		want        string
	}{
		{"fresh schema", false, dbGrant, true, true, false, ""},
		{"only initialized ledger", true, dbGrant, true, true, true, ""},
		{"unversioned schema with objects", false, dbGrant, false, true, false, "schema contains existing objects"},
		{"version zero with objects", true, dbGrant, false, true, false, "schema contains existing objects"},
		{"non-InnoDB version-zero ledger", true, dbGrant, true, true, false, "invalid migration ledger"},
		{"unreadable inventory", false, dbGrant, false, false, false, "cannot inspect database objects"},
		{"objects could be hidden", false, "GRANT SELECT ON `kg_test`.`goose_db_version` TO 'synthetic'@'%'", false, false, false, "cannot confirm visibility"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			t.Cleanup(func() { _ = db.Close() })
			query := mock.ExpectQuery(listHistory)
			if tc.ledger {
				query.WillReturnRows(deploymentHistory(0, -1))
			} else {
				query.WillReturnError(&mysqldrv.MySQLError{Number: 1146})
			}
			expectDeploymentGrants(mock, tc.grant)
			if tc.grant == dbGrant {
				objects := mock.ExpectQuery(`(?i)SELECT .*information_schema\.tables.*information_schema\.routines.*information_schema\.events`).
					WithArgs(!tc.ledger, "goose_db_version")
				if tc.inventoryOK {
					objects.WillReturnRows(sqlmock.NewRows([]string{"empty"}).AddRow(tc.empty))
				} else {
					objects.WillReturnError(errors.New("private details"))
				}
			}
			if tc.ledger && tc.empty {
				expectLedgerShape(mock, tc.validLedger)
			}
			if tc.want == "" {
				mock.ExpectQuery(initialSettingsQuery).
					WillReturnRows(sqlmock.NewRows([]string{"binary", "trust", "innodb"}).AddRow(false, false, true))
				expectDeploymentGrants(mock, dbGrant)
				expectContactTriggers(mock).WillReturnRows(sqlmock.NewRows([]string{"found"}).AddRow(false))
			}

			err = checkForwardMetadata(context.Background(), db, "deploy-up", nil)
			if tc.want == "" {
				require.NoError(t, err)
			} else {
				require.ErrorContains(t, err, tc.want)
				require.NotContains(t, err.Error(), "private details")
			}
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}

func expectDeploymentGrants(mock sqlmock.Sqlmock, grants ...string) {
	mock.ExpectQuery("SELECT DATABASE.*CURRENT_USER").WillReturnRows(
		sqlmock.NewRows([]string{"schema", "partial_revokes", "account"}).AddRow("kg_test", true, "synthetic@%"))
	rows := sqlmock.NewRows([]string{"grant"})
	for _, grant := range grants {
		rows.AddRow(grant)
	}
	mock.ExpectQuery("SHOW GRANTS FOR CURRENT_USER").WillReturnRows(rows)
}

func deploymentHistory(latest, omitted int) *sqlmock.Rows {
	history := sqlmock.NewRows([]string{"version_id", "is_applied"})
	for version := latest; version >= 0; version-- {
		if version != omitted {
			history.AddRow(version, true)
		}
	}
	return history
}
