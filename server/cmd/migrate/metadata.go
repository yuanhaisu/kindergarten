package main

import (
	"context"
	"database/sql"
	"errors"
	"regexp"
	"slices"
	"strconv"
	"strings"

	mysqldrv "github.com/go-sql-driver/mysql"
	"github.com/pressly/goose/v3"
	"github.com/pressly/goose/v3/database"
)

// MySQL silently hides triggers from INFORMATION_SCHEMA.TRIGGERS when
// the current account lacks TRIGGER. Prove visibility before goose starts
// applying these migrations, including on interrupted DDL retries.
var triggerTargets = map[int64][]string{
	26: {"miniapp_pairs", "miniapp_endpoints"},
	27: {"dedicated_contacts", "dedicated_contact_history", "dedicated_member_revisions"},
	28: {"miniapp_verifications", "miniapp_releases"},
	29: {"miniapp_bindings", "miniapp_consents"},
	30: {"miniapp_notice_dispatches"},
	31: {"files"},
	32: {"dedicated_user_profiles"},
}

const (
	firstVerifiedStep  = 24
	stagedMigrationEnd = 32
)

func checkForwardMetadata(ctx context.Context, db *sql.DB, command string, args []string) error {
	target := int64(stagedMigrationEnd)
	switch command {
	case "up", "up-by-one", "deploy-up":
	case "up-to":
		if len(args) == 0 {
			return nil // goose reports invalid commands
		}
		v, err := strconv.ParseInt(args[0], 10, 64)
		if err != nil || v < 26 {
			return nil
		}
		target = min(target, v)
	default:
		return nil
	}

	var current, highest int64
	if command == "deploy-up" {
		version, err := deploymentVersion(ctx, db)
		if err != nil {
			return err
		}
		current, highest = version, version
	} else {
		version, maxVersion, err := migrationVersions(ctx, db)
		if err != nil {
			return errors.New("migration metadata: cannot read migration history")
		}
		current, highest = version, maxVersion
	}
	if current >= target || (command == "up-by-one" && highest < 25) {
		return nil
	}
	if current != highest {
		return errors.New("migration metadata: inconsistent migration history; review the version ledger before retrying")
	}
	if command == "up-by-one" {
		target = current + 1
	}
	var tables []string
	for v := max(current+1, 26); v <= target; v++ {
		tables = append(tables, triggerTargets[v]...)
	}
	if err := requireTriggerVisibility(ctx, db, tables); err != nil {
		return err
	}
	// The published 27 SQL checks legacy definitions but cannot detect
	// triggers on tables left behind by an interrupted upgrade.
	if current < 27 && target >= 27 {
		return checkContactTriggers(ctx, db)
	}
	return nil
}

func checkContactTriggers(ctx context.Context, db *sql.DB) error {
	t := triggerTargets[27]
	var found bool
	err := db.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM information_schema.triggers
			WHERE event_object_schema=DATABASE() AND event_object_table IN (?,?,?))`,
		t[0], t[1], t[2]).Scan(&found)
	if err != nil {
		return errors.New("migration metadata: cannot inspect triggers for migration 27")
	}
	if found {
		return errors.New("migration metadata: unexpected trigger before migration 27; preserve contact history and review before retrying")
	}
	return nil
}

// Goose v3.24.3 uses the highest recorded number for up, but version
// takes the newest applied row after ignoring superseded entries. Read
// the same ordered history once, without creating a missing ledger.
func migrationVersions(ctx context.Context, db *sql.DB) (current, highest int64, err error) {
	history, err := readMigrationHistory(ctx, db)
	if err != nil {
		if missingMigrationHistory(err) {
			return 0, 0, nil
		}
		return 0, 0, err
	}
	current = -1
	reverted := make(map[int64]bool)
	for _, row := range history {
		highest = max(highest, row.Version)
		if current < 0 && !reverted[row.Version] {
			if row.IsApplied {
				current = row.Version
			} else {
				reverted[row.Version] = true
			}
		}
	}
	if current < 0 {
		return 0, 0, goose.ErrNoNextVersion
	}
	return current, highest, nil
}

func readMigrationHistory(ctx context.Context, db *sql.DB) ([]*database.ListMigrationsResult, error) {
	store, err := database.NewStore(database.DialectMySQL, goose.TableName())
	if err != nil {
		return nil, err
	}
	return store.ListMigrations(ctx, db)
}

func missingMigrationHistory(err error) bool {
	var mysqlErr *mysqldrv.MySQLError
	return errors.As(err, &mysqlErr) && mysqlErr.Number == 1146
}

// SHOW GRANTS uses the session's identifier quoting. Match whole privileges,
// ignoring column lists such as UPDATE (file_url) on a mixed table grant.
const identifier = "(?:`(?:``|[^`])+`|\"(?:\"\"|[^\"])+\"|[a-zA-Z0-9_$]+)"
const columnList = " \\(" + identifier + "(?:, " + identifier + ")*\\)"

var grantLine = regexp.MustCompile("^(GRANT|REVOKE) ((?:[A-Z0-9_, ]|" + columnList + ")+) ON (" +
	identifier + "|\\*)\\.(" + identifier + "|\\*) (?:TO|FROM) ")
var columnNames = regexp.MustCompile(columnList)

func unquoteName(s string) string {
	if q := s[:1]; q == "`" || q == "\"" {
		return strings.ReplaceAll(s[1:len(s)-1], q+q, q)
	}
	return s
}

// With partial_revokes OFF, overlapping database grants do not add up.
// A grant without TRIGGER can shadow one which has it. Do not try to
// reproduce MySQL's grant ordering: only discard clearly unrelated scopes.
func mayCoverSchema(name, schema string) bool {
	if i := strings.IndexAny(name, "\\_%"); i >= 0 {
		return strings.HasPrefix(strings.ToLower(schema), strings.ToLower(name[:i]))
	}
	return strings.EqualFold(name, schema)
}

func requireTriggerVisibility(ctx context.Context, db *sql.DB, tables []string) error {
	grants, err := readMetadataGrants(ctx, db)
	if err != nil || !grants.permits("TRIGGER", tables) {
		return errors.New("migration metadata: cannot confirm TRIGGER privilege on all affected tables; verify the migration account before retrying")
	}
	return nil
}

type metadataGrants struct {
	schema         string
	partialRevokes bool
	lines          []string
}

func readMetadataGrants(ctx context.Context, db *sql.DB) (metadataGrants, error) {
	var grants metadataGrants
	var account string
	err := db.QueryRowContext(ctx, "SELECT DATABASE(), @@GLOBAL.partial_revokes, CURRENT_USER()").
		Scan(&grants.schema, &grants.partialRevokes, &account)
	if err != nil {
		return grants, err
	}
	// Overlapping host patterns can make SHOW GRANTS describe a different
	// database grant from the one taking effect for the connecting host.
	// Support named accounts at the default host or an exact address only.
	name, host, ok := strings.Cut(account, "@")
	if grants.schema == "" || !ok || name == "" || host == "" || (host != "%" && strings.ContainsAny(host, "@_%/\\")) {
		return grants, errors.New("ambiguous database or migration account")
	}
	// Unlike SCHEMA_PRIVILEGES, this includes grants from enabled roles.
	rows, err := db.QueryContext(ctx, "SHOW GRANTS FOR CURRENT_USER")
	if err != nil {
		return grants, err
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var line string
		if err := rows.Scan(&line); err != nil {
			return grants, err
		}
		grants.lines = append(grants.lines, line)
	}
	return grants, rows.Err()
}

// A nil table list requires coverage of the whole schema. Table grants
// cannot prove that an object elsewhere in the schema is visible.
func (grants metadataGrants) permits(privilege string, tables []string) bool {
	granted := make(map[string]bool)
	var schemaGrant, uncertainSchema bool
	for _, line := range grants.lines {
		m := grantLine.FindStringSubmatch(line)
		if m == nil {
			if strings.HasPrefix(line, "REVOKE ") {
				return false // never ignore an unreadable restriction
			}
			if !grants.partialRevokes && strings.Contains(line, " ON ") && strings.Contains(line, ".* ") {
				uncertainSchema = true
			}
			continue
		}
		// SUPER exists only at global scope. Schema- or table-level ALL is
		// never evidence of authority to create triggers under binary logging.
		if privilege == "SUPER" && (m[3] != "*" || m[4] != "*") {
			continue
		}
		privileges := columnNames.ReplaceAllString(m[2], "")
		dbName := unquoteName(m[3])
		if privileges != "ALL PRIVILEGES" && !slices.Contains(strings.Split(privileges, ", "), privilege) {
			if !grants.partialRevokes && m[1] == "GRANT" && m[3] != "*" && m[4] == "*" && mayCoverSchema(dbName, grants.schema) {
				uncertainSchema = true
			}
			continue
		}
		if !grants.partialRevokes && m[4] == "*" {
			dbName = strings.NewReplacer("\\_", "_", "\\%", "%").Replace(dbName)
		}
		if m[3] != "*" && dbName != grants.schema {
			continue
		}
		if m[1] == "REVOKE" {
			return false
		}
		if m[4] == "*" {
			if m[3] == "*" {
				granted["*"] = true
			} else if grants.partialRevokes || !strings.Contains(grants.schema, "\\") {
				schemaGrant = true
			}
		} else if table := unquoteName(m[4]); table != "*" {
			granted[table] = true
		}
	}
	if granted["*"] || (schemaGrant && !uncertainSchema) {
		return true
	}
	for _, table := range tables {
		if !granted[table] {
			return false
		}
	}
	return len(tables) > 0
}
