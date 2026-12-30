package main

import (
	"context"
	"database/sql/driver"
	"encoding/json"
	"slices"
	"testing"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/stretchr/testify/require"
)

func TestDedicatedContractRejectsSchemaWithoutBusinessOpen(t *testing.T) {
	db, mock, err := sqlmock.New()
	require.NoError(t, err)
	t.Cleanup(func() { _ = db.Close() })
	mock.ExpectQuery(`(?i)SELECT .*information_schema\.columns.*information_schema\.statistics`).
		WithArgs(requiredBusinessOpen{}, requiredBusinessOpen{}).
		WillReturnRows(sqlmock.NewRows([]string{"compatible"}).AddRow(false))

	err = checkDedicatedContract(context.Background(), db)
	require.ErrorContains(t, err, "required database structure")
	require.NoError(t, mock.ExpectationsWereMet())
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
