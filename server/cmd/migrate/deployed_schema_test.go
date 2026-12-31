package main

import (
	"context"
	"database/sql/driver"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/stretchr/testify/require"
)

const dedicatedColumnsQuery = `(?i)SELECT .*JSON_TABLE.*information_schema\.columns`
const dedicatedIndexesQuery = `(?i)SELECT table_name, index_name, seq_in_index.*information_schema\.statistics`

func TestDedicatedContractRejectsSchemaWithoutBusinessOpen(t *testing.T) {
	db, mock, err := sqlmock.New()
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	mock.ExpectQuery(dedicatedColumnsQuery).
		WithArgs(requiredBusinessOpen{}).
		WillReturnRows(sqlmock.NewRows([]string{"compatible"}).AddRow(false))

	err = checkDedicatedContract(context.Background(), db)
	require.ErrorContains(t, err, "required database structure")
	require.NoError(t, mock.ExpectationsWereMet())
}

func TestDeployUpRequiresDedicatedIdentitySchema(t *testing.T) {
	for _, compatible := range []bool{false, true} {
		name := "rejects missing structure"
		if compatible {
			name = "accepts intact structure"
		}
		t.Run(name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			t.Cleanup(func() { _ = db.Close() })
			mock.ExpectQuery(listHistory).WillReturnRows(deploymentHistory(32, -1))
			expectDeploymentGrants(mock, "GRANT ALL PRIVILEGES ON `kg_test`.* TO 'synthetic'@'%'")
			expectLedgerShape(mock, true)
			expectDeployedTriggers(mock).WillReturnRows(sqlmock.NewRows([]string{"found"}).AddRow(false))
			mock.ExpectQuery(`(?i)SELECT .*information_schema\.tables.*dedicated_user_profiles`).
				WillReturnRows(sqlmock.NewRows([]string{"compatible"}).AddRow(true))
			mock.ExpectQuery(dedicatedColumnsQuery).
				WithArgs(requiredIdentitySchema{}).
				WillReturnRows(sqlmock.NewRows([]string{"compatible"}).AddRow(compatible))
			if compatible {
				mock.ExpectQuery(dedicatedIndexesQuery).WithArgs(requiredIdentitySchema{}).
					WillReturnRows(publishedIndexRows()).RowsWillBeClosed()
				mock.ExpectQuery(generatedKeyQuery).WillReturnRows(generatedKeyRows(queueKey, contactKey, loginKey)).RowsWillBeClosed()
			}

			err = checkForwardMetadata(context.Background(), db, "deploy-up", nil)
			if compatible {
				require.NoError(t, err)
			} else {
				require.ErrorContains(t, err, "required database structure")
			}
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}

func TestDeployUpRejectsAdditionalUniqueMemberKey(t *testing.T) {
	db, mock, err := sqlmock.New()
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	mock.ExpectQuery(listHistory).WillReturnRows(deploymentHistory(32, -1))
	expectDeploymentGrants(mock, "GRANT ALL PRIVILEGES ON `kg_test`.* TO 'synthetic'@'%'")
	expectLedgerShape(mock, true)
	expectDeployedTriggers(mock).WillReturnRows(sqlmock.NewRows([]string{"found"}).AddRow(false))
	mock.ExpectQuery(`(?i)SELECT .*information_schema\.tables.*dedicated_user_profiles`).
		WillReturnRows(sqlmock.NewRows([]string{"compatible"}).AddRow(true))
	mock.ExpectQuery(dedicatedColumnsQuery).
		WillReturnRows(sqlmock.NewRows([]string{"compatible"}).AddRow(true))
	// The published primary key is intact, but this additional conflict
	// target can redirect the second member's authorization revision upsert.
	mock.ExpectQuery(dedicatedIndexesQuery).
		WillReturnRows(publishedIndexRows().
			AddRow("dedicated_member_revisions", "uq_one_member", 1, "kindergarten_id", false, true, false).
			AddRow("dedicated_member_revisions", "uq_one_member", 2, "role", false, true, false)).RowsWillBeClosed()
	err = checkForwardMetadata(context.Background(), db, "deploy-up", nil)
	require.ErrorContains(t, err, "required database structure")
	require.NoError(t, mock.ExpectationsWereMet())
}

// These keys are from the published migrations. Include ordinary auxiliary
// indexes to exercise acceptance of a complete, compatible installation.
func publishedIndexRows() *sqlmock.Rows {
	rows := sqlmock.NewRows([]string{"table_name", "index_name", "seq_in_index", "column_name", "non_unique", "valid", "functional"})
	for _, key := range []struct {
		table, name, columns string
		nonUnique            bool
	}{
		{"clients", "PRIMARY", "id", false},
		{"clients", "uk_clients_app_id", "app_id", false},
		{"dedicated_contact_history", "PRIMARY", "kindergarten_id,role,phone", false},
		{"dedicated_contacts", "PRIMARY", "id", false},
		{"dedicated_contacts", "uk_dedicated_member", "kindergarten_id,role,user_id", false},
		{"dedicated_contacts", "uk_dedicated_phone", "kindergarten_id,role,active_phone", false},
		{"dedicated_member_revisions", "PRIMARY", "kindergarten_id,role,user_id", false},
		{"dedicated_user_profiles", "PRIMARY", "kindergarten_id,user_id,source_role,identity_id,contact_id,member_version", false},
		{"files", "PRIMARY", "id", false},
		{"files", "idx_files_media_source", "file_url", true},
		{"miniapp_bindings", "PRIMARY", "identity_id", false},
		{"miniapp_consents", "PRIMARY", "identity_id,kindergarten_id,role,policy_version", false},
		{"miniapp_endpoints", "PRIMARY", "client_id", false},
		{"miniapp_endpoints", "uk_endpoint_role", "kindergarten_id,role", false},
		{"miniapp_notice_dispatches", "PRIMARY", "id", false},
		{"miniapp_notice_dispatches", "idx_dispatch_history", "kindergarten_id,notice_id,id", true},
		{"miniapp_notice_dispatches", "uq_dispatch_active", "active_notice_id", false},
		{"miniapp_pairs", "PRIMARY", "kindergarten_id", false},
		{"miniapp_releases", "PRIMARY", "client_id,release_version", false},
		{"miniapp_verifications", "PRIMARY", "client_id", false},
		{"user_identities", "PRIMARY", "id", false},
		{"user_identities", "uk_user_identities_app_open", "app_id,open_id", false},
		{"user_identities", "uk_user_identities_user_app", "user_id,app_id", false},
		{"users", "PRIMARY", "id", false},
		{"users", "idx_users_deleted_at", "deleted_at", true},
		{"users", "idx_users_phone", "phone", true},
		{"users", "uk_users_phone_active", "phone_active", false},
	} {
		for i, column := range strings.Split(key.columns, ",") {
			rows.AddRow(key.table, key.name, i+1, column, key.nonUnique, true, false)
		}
	}
	return rows
}

// Migration 12 defines AppID ownership; migration 13 defines both directions
// of the identity mapping. Verify that the deployment asks MySQL about them.
type requiredIdentitySchema struct{}

func (requiredIdentitySchema) Match(value driver.Value) bool {
	encoded, ok := value.(string)
	if !ok {
		return false
	}
	var tables []requiredTable
	if json.Unmarshal([]byte(encoded), &tables) != nil {
		return false
	}
	for _, want := range []requiredTable{
		{
			Name: "clients",
			Columns: []string{"id", "created_at", "updated_at", "deleted_at", "app_id", "role", "scope_kind", "scope_id",
				"status", "release_version", "credential_ref"},
			Indexes: []requiredIndex{{Name: "PRIMARY", Columns: "id"}, {Name: "uk_clients_app_id", Columns: "app_id"}},
		},
		{
			Name:    "user_identities",
			Columns: []string{"id", "created_at", "updated_at", "user_id", "app_id", "open_id", "union_id"},
			Indexes: []requiredIndex{{Name: "PRIMARY", Columns: "id"}, {Name: "uk_user_identities_app_open", Columns: "app_id,open_id"}, {Name: "uk_user_identities_user_app", Columns: "user_id,app_id"}},
		},
	} {
		if !slices.ContainsFunc(tables, func(got requiredTable) bool {
			return got.Name == want.Name && slices.Equal(got.Columns, want.Columns) && slices.Equal(got.Indexes, want.Indexes)
		}) {
			return false
		}
	}
	return true
}

// The database boundary test asserts that the new inspection asks about the
// missing column and its garden key. The MySQL fixture exercises the SQL.
type requiredBusinessOpen struct{}

func (requiredBusinessOpen) Match(value driver.Value) bool {
	encoded, ok := value.(string)
	if !ok {
		return false
	}
	var tables []struct {
		Name    string
		Columns []string
		Indexes []struct{ Name, Columns string }
	}
	if json.Unmarshal([]byte(encoded), &tables) != nil {
		return false
	}
	for _, table := range tables {
		if table.Name == "miniapp_pairs" && slices.Contains(table.Columns, "business_open") {
			return slices.ContainsFunc(table.Indexes, func(index struct{ Name, Columns string }) bool {
				return index.Name == "PRIMARY" && index.Columns == "kindergarten_id"
			})
		}
	}
	return false
}

// MySQL 8.0 reports escaped quotes in some sessions. These are the
// three keys observed on a clean run of migrations 13, 27 and 30.
const queueKey = "if((`state` = _ascii\\'queued\\'),`notice_id`,NULL)"
const contactKey = "if(`active`,`phone`,NULL)"
const loginKey = "if(((`deleted_at` is null) and (`phone` <> _utf8mb4\\'\\')),`phone`,NULL)"

func generatedKeyRows(dispatch, member, user string) *sqlmock.Rows {
	keys := sqlmock.NewRows([]string{"table_name", "generation_expression"}).
		AddRow("miniapp_notice_dispatches", dispatch).
		AddRow("dedicated_contacts", member)
	if user != "" {
		keys.AddRow("users", user)
	}
	return keys
}

const generatedKeyQuery = "(?i)SELECT .*generation_expression.*information_schema\\.columns"

func TestDeployUpCannotInspectGeneratedKeys(t *testing.T) {
	for _, failure := range []string{"query", "row", "scan"} {
		t.Run(failure, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			t.Cleanup(func() { _ = db.Close() })
			query := mock.ExpectQuery(generatedKeyQuery)
			switch failure {
			case "query":
				query.WillReturnError(errors.New("private details"))
			case "row":
				query.WillReturnRows(generatedKeyRows(queueKey, contactKey, loginKey).RowError(1, errors.New("private details"))).RowsWillBeClosed()
			case "scan":
				query.WillReturnRows(sqlmock.NewRows([]string{"table_name", "generation_expression"}).AddRow("users", nil)).RowsWillBeClosed()
			}
			err = checkGeneratedKeys(context.Background(), db)
			require.ErrorContains(t, err, "cannot inspect generated keys")
			require.NotContains(t, err.Error(), "private details")
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}

func TestDeployUpRequiresGeneratedKeys(t *testing.T) {
	const queue, contact, login = queueKey, contactKey, loginKey
	for _, tc := range []struct {
		name, dispatch, member, user string
		valid                        bool
	}{
		{"current schema", queue, contact, login, true},
		{"unescaped quotes", "if((`state` = _ascii'queued'),`notice_id`,NULL)", contact, "if(((`deleted_at` is null) and (`phone` <> _utf8mb4'')),`phone`,NULL)", true},
		{"changed literal", "if((`state` = _ascii'que ued'),`notice_id`,NULL)", contact, login, false},
		{"changed state case", "if((`state` = _ascii'QUEUED'),`notice_id`,NULL)", contact, login, false},
		{"inverted contact", queue, "if(not(`active`),`phone`,NULL)", login, false},
		{"deleted login", queue, contact, "if(((`deleted_at` is not null) and (`phone` <> _utf8mb4'')),`phone`,NULL)", false},
		{"missing login", queue, contact, "", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			db, mock, err := sqlmock.New()
			require.NoError(t, err)
			t.Cleanup(func() { _ = db.Close() })
			mock.ExpectQuery(listHistory).WillReturnRows(deploymentHistory(32, -1))
			expectDeploymentGrants(mock, "GRANT ALL PRIVILEGES ON `kg_test`.* TO 'synthetic'@'%'")
			expectLedgerShape(mock, true)
			expectDeployedTriggers(mock).WillReturnRows(sqlmock.NewRows([]string{"found"}).AddRow(false))
			mock.ExpectQuery("(?i)SELECT .*information_schema.tables.*dedicated_user_profiles").
				WillReturnRows(sqlmock.NewRows([]string{"compatible"}).AddRow(true))
			mock.ExpectQuery(dedicatedColumnsQuery).
				WillReturnRows(sqlmock.NewRows([]string{"compatible"}).AddRow(true))
			mock.ExpectQuery(dedicatedIndexesQuery).WillReturnRows(publishedIndexRows()).RowsWillBeClosed()
			mock.ExpectQuery(generatedKeyQuery).WillReturnRows(generatedKeyRows(tc.dispatch, tc.member, tc.user)).RowsWillBeClosed()

			err = checkForwardMetadata(context.Background(), db, "deploy-up", nil)
			if tc.valid {
				require.NoError(t, err)
			} else {
				require.ErrorContains(t, err, "required database structure")
			}
			require.NoError(t, mock.ExpectationsWereMet())
		})
	}
}
