package main

import (
	"context"
	"errors"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	mysqldrv "github.com/go-sql-driver/mysql"
	"github.com/stretchr/testify/require"
)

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
	mock.ExpectQuery(`(?i)SELECT .*information_schema\.columns.*information_schema\.statistics.*information_schema\.triggers`).
		WillReturnRows(sqlmock.NewRows([]string{"valid"}).AddRow(ok))
}

func TestDeployUpRejectsMalformedCurrentLedger(t *testing.T) {
	db, mock, err := sqlmock.New()
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	mock.ExpectQuery(listHistory).WillReturnRows(deploymentHistory(32, -1))
	expectDeploymentGrants(mock, "GRANT TRIGGER ON `kg_test`.`goose_db_version` TO 'synthetic'@'%'")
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

func TestDeployUpInitialTriggerPolicy(t *testing.T) {
	const grant = "GRANT ALL PRIVILEGES ON `kg_test`.* TO 'synthetic'@'%'"
	const global = "GRANT SELECT, CREATE ROUTINE, EVENT, TRIGGER, SUPER ON *.* TO 'synthetic'@'%'"
	for _, tc := range []struct {
		name  string
		grant string
		log   bool
		trust bool
		want  bool
	}{
		{"schema grants cannot bypass binary log policy", grant, true, false, false},
		{"trigger creation permitted by server", grant, true, true, true},
		{"binary logging disabled", grant, false, false, true},
		{"global authority already present", global, true, false, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			t.Cleanup(func() { _ = db.Close() })
			mock.ExpectQuery(listHistory).WillReturnError(&mysqldrv.MySQLError{Number: 1146})
			expectDeploymentGrants(mock, tc.grant)
			mock.ExpectQuery("(?i)SELECT .*information_schema.tables.*information_schema.routines.*information_schema.events").
				WillReturnRows(sqlmock.NewRows([]string{"empty"}).AddRow(true))
			mock.ExpectQuery("(?i)SELECT @@GLOBAL.log_bin, @@GLOBAL.log_bin_trust_function_creators").
				WillReturnRows(sqlmock.NewRows([]string{"binary", "trust"}).AddRow(tc.log, tc.trust))
			if tc.want {
				expectDeploymentGrants(mock, tc.grant)
				expectContactTriggers(mock).WillReturnRows(sqlmock.NewRows([]string{"found"}).AddRow(false))
			}
			err = checkForwardMetadata(context.Background(), db, "deploy-up", nil)
			if tc.want {
				require.NoError(t, err)
			} else {
				require.ErrorContains(t, err, "binary logging")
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
		{"missing required structure", false, nil, "required database structure"},
		{"unreadable schema", false, errors.New("private details"), "cannot inspect database structure"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			t.Cleanup(func() { _ = db.Close() })
			mock.ExpectQuery(listHistory).WillReturnRows(deploymentHistory(32, -1))
			expectDeploymentGrants(mock, "GRANT TRIGGER ON `kg_test`.`goose_db_version` TO 'synthetic'@'%'")
			expectLedgerShape(mock, true)
			query := mock.ExpectQuery(`(?i)SELECT .*information_schema\.tables.*information_schema\.columns.*dedicated_user_profiles`).
				WithArgs("goose_db_version")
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
		{"malformed version-zero ledger", true, dbGrant, true, true, false, "invalid migration ledger"},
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
				mock.ExpectQuery(`(?i)SELECT .*information_schema\.columns.*information_schema\.statistics.*information_schema\.triggers`).
					WillReturnRows(sqlmock.NewRows([]string{"valid"}).AddRow(tc.validLedger))
			}
			if tc.want == "" {
				mock.ExpectQuery("(?i)SELECT @@GLOBAL.log_bin, @@GLOBAL.log_bin_trust_function_creators").
					WillReturnRows(sqlmock.NewRows([]string{"binary", "trust"}).AddRow(false, false))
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

func expectDeploymentGrants(mock sqlmock.Sqlmock, grant string) {
	mock.ExpectQuery("SELECT DATABASE.*CURRENT_USER").WillReturnRows(
		sqlmock.NewRows([]string{"schema", "partial_revokes", "account"}).AddRow("kg_test", true, "synthetic@%"))
	mock.ExpectQuery("SHOW GRANTS FOR CURRENT_USER").WillReturnRows(sqlmock.NewRows([]string{"grant"}).AddRow(grant))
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
