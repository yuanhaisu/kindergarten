package main

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"github.com/pressly/goose/v3"

	"kindergarten-server/migrations"
)

// An absent ledger is allowed only for the empty installation path. Both
// entry points check the complete embedded history before Goose can write.
const noMigrationLedger int64 = -1

func recordedDeploymentVersion(ctx context.Context, db *sql.DB) (int64, error) {
	history, err := readMigrationHistory(ctx, db)
	if missingMigrationHistory(err) {
		return noMigrationLedger, nil
	}
	if err != nil {
		return 0, errors.New("deploy-up: cannot read migration history; review the target database before retrying")
	}

	// Use the same embedded source versions as goose. Future releases may
	// skip reserved numbers, so an integer range is not the release ledger.
	provider, err := goose.NewProvider(goose.DialectMySQL, db, migrations.FS)
	if err != nil {
		return 0, errors.New("deploy-up: cannot read embedded migration versions")
	}
	sources := provider.ListSources()
	inconsistent := errors.New("deploy-up: inconsistent migration history; preserve the ledger and review before retrying")
	if len(history) == 0 {
		return 0, inconsistent
	}
	for _, row := range history {
		if row.Version > sources[len(sources)-1].Version {
			return 0, errors.New("deploy-up: database version is newer than this release")
		}
	}
	if len(history)-1 > len(sources) {
		return 0, inconsistent
	}
	for i, row := range history {
		var expected int64
		if sourceIndex := len(history) - i - 2; sourceIndex >= 0 {
			expected = sources[sourceIndex].Version
		}
		if !row.IsApplied || row.Version != expected {
			return 0, inconsistent
		}
	}
	return history[0].Version, nil
}

// A verified manual upgrade may cross exactly one approved boundary. This
// check cannot replace the operator's data review between releases.
func checkVerifiedStep(ctx context.Context, db *sql.DB, target int64) error {
	current, err := recordedDeploymentVersion(ctx, db)
	if err != nil {
		return err
	}
	if target < firstVerifiedStep || target > stagedMigrationEnd || current+1 != target {
		return errors.New("verified upgrade requires the next migration in the staged sequence; follow deployment runbook §1.2")
	}
	tables := append([]string{goose.TableName()}, triggerTargets[target]...)
	if err := requireTriggerVisibility(ctx, db, tables); err != nil {
		return err
	}
	if err := checkMigrationLedger(ctx, db); err != nil {
		return err
	}
	if target == 27 {
		return checkContactTriggers(ctx, db)
	}
	return nil
}

func deploymentVersion(ctx context.Context, db *sql.DB) (int64, error) {
	current, err := recordedDeploymentVersion(ctx, db)
	if err != nil {
		return 0, err
	}
	if current == noMigrationLedger {
		return 0, checkEmptyDeploymentSchema(ctx, db, false)
	}
	if current == 0 {
		return 0, checkEmptyDeploymentSchema(ctx, db, true)
	}
	if current < stagedMigrationEnd {
		return 0, errors.New("deploy-up: staged upgrade required; follow deployment runbook §1.2 and use up-to for each approved step")
	}
	// Include the shared identity tables and both legacy writes in the
	// binding transaction. The migration 17 guards are on a separate table.
	tables := []string{"kindergartens", "users", "clients", "user_identities", "teacher_invitations", "operation_logs"}
	for version := int64(26); version <= stagedMigrationEnd; version++ {
		tables = append(tables, triggerTargets[version]...)
	}
	if err := requireTriggerVisibility(ctx, db, append([]string{goose.TableName()}, tables...)); err != nil {
		return 0, err
	}
	if err := checkMigrationLedger(ctx, db); err != nil {
		return 0, err
	}
	if err := checkDeployedTriggers(ctx, db, tables); err != nil {
		return 0, err
	}
	return current, checkDeployedSchema(ctx, db, tables)
}

func checkEmptyDeploymentSchema(ctx context.Context, db *sql.DB, hasLedger bool) error {
	// These information_schema views hide objects that an account cannot
	// see. A table-specific grant cannot establish that the schema is empty.
	grants, err := readMetadataGrants(ctx, db)
	if err != nil || !grants.permits("SELECT", nil) || !grants.permits("EVENT", nil) ||
		!grants.permits("CREATE ROUTINE", nil) || (hasLedger && !grants.permits("TRIGGER", []string{goose.TableName()})) {
		return errors.New("deploy-up: cannot confirm visibility of all database objects for first-time installation; verify the migration account")
	}
	var empty bool
	err = db.QueryRowContext(ctx, `SELECT NOT EXISTS (
		SELECT 1 FROM information_schema.tables WHERE BINARY table_schema=BINARY DATABASE()
		 AND (? OR BINARY table_name<>? OR table_type<>'BASE TABLE')
	) AND NOT EXISTS (
		SELECT 1 FROM information_schema.routines WHERE BINARY routine_schema=BINARY DATABASE()
	) AND NOT EXISTS (
		SELECT 1 FROM information_schema.events WHERE BINARY event_schema=BINARY DATABASE()
	)`, !hasLedger, goose.TableName()).Scan(&empty)
	if err != nil {
		return errors.New("deploy-up: cannot inspect database objects; review the target database before retrying")
	}
	if !empty {
		return errors.New("deploy-up: schema contains existing objects without a completed migration history; follow deployment runbook §1.2 and preserve existing objects")
	}
	if hasLedger {
		if err := checkMigrationLedger(ctx, db); err != nil {
			return err
		}
	}
	// Migration 17 installs append-only guards. MySQL 8 can reject CREATE
	// TRIGGER under binary logging even with schema-level ALL. Stop before
	// applying the first sixteen migrations. Goose also creates a missing
	// ledger using the session's default storage engine.
	var binlog, trusted, innodbDefault bool
	if err := db.QueryRowContext(ctx, `SELECT @@GLOBAL.log_bin, @@GLOBAL.log_bin_trust_function_creators,
		@@SESSION.default_storage_engine = 'InnoDB'`).Scan(&binlog, &trusted, &innodbDefault); err != nil {
		return errors.New("deploy-up: cannot check initial storage engine and binary logging policies")
	}
	if !hasLedger && !innodbDefault {
		return errors.New("deploy-up: creating the migration ledger requires InnoDB as the session default storage engine")
	}
	if binlog && !trusted && !grants.permits("SUPER", nil) {
		return errors.New("deploy-up: binary logging policy blocks initial triggers; ask the database administrator to review migration 17")
	}
	return nil
}

func checkMigrationLedger(ctx context.Context, db *sql.DB) error {
	name := goose.TableName()
	var valid bool
	err := db.QueryRowContext(ctx, `SELECT EXISTS (
		SELECT 1 FROM information_schema.tables WHERE BINARY table_schema=BINARY DATABASE()
		 AND BINARY table_name=? AND table_type='BASE TABLE' AND engine='InnoDB'
	) AND (SELECT COUNT(*) FROM information_schema.columns
		WHERE BINARY table_schema=BINARY DATABASE() AND BINARY table_name=?) = 4
	AND (SELECT COUNT(*) FROM information_schema.columns
		WHERE BINARY table_schema=BINARY DATABASE() AND BINARY table_name=? AND (
		  (column_name='id' AND data_type='bigint' AND column_type LIKE '%unsigned' AND extra='auto_increment')
		  OR (column_name='version_id' AND data_type='bigint' AND column_type NOT LIKE '%unsigned' AND is_nullable='NO' AND extra='')
		  OR (column_name='is_applied' AND data_type='tinyint' AND is_nullable='NO' AND extra='')
		  OR (column_name='tstamp' AND data_type='timestamp' AND is_nullable='YES'
		      AND LOWER(column_default) IN ('current_timestamp','current_timestamp()'))
		)) = 4
	AND (SELECT COUNT(*) FROM information_schema.statistics
		WHERE BINARY table_schema=BINARY DATABASE() AND BINARY table_name=? AND non_unique=0) = 1
	AND EXISTS (SELECT 1 FROM information_schema.statistics
		WHERE BINARY table_schema=BINARY DATABASE() AND BINARY table_name=? AND index_name='PRIMARY' AND column_name='id')
	AND NOT EXISTS (SELECT 1 FROM information_schema.triggers
		WHERE BINARY event_object_schema=BINARY DATABASE() AND BINARY event_object_table=?)
	AND (SELECT COUNT(*) FROM information_schema.table_constraints
		WHERE BINARY table_schema=BINARY DATABASE() AND BINARY table_name=?) = 1`,
		name, name, name, name, name, name, name).Scan(&valid)
	if err != nil {
		return errors.New("deploy-up: cannot inspect the migration ledger; review the target database before retrying")
	}
	if !valid {
		return errors.New("deploy-up: invalid migration ledger; preserve it and review before retrying")
	}
	return nil
}

func tableQueryArguments(tables []string) (string, []any) {
	args := make([]any, len(tables))
	for i, table := range tables {
		args[i] = table
	}
	return strings.TrimSuffix(strings.Repeat("?,", len(tables)), ","), args
}

func checkDeployedTriggers(ctx context.Context, db *sql.DB, tables []string) error {
	placeholders, args := tableQueryArguments(tables)
	var found bool
	err := db.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM information_schema.triggers
		WHERE BINARY event_object_schema=BINARY DATABASE() AND BINARY event_object_table IN (`+placeholders+`))`,
		args...).Scan(&found)
	if err != nil {
		return errors.New("deploy-up: cannot inspect triggers on required tables; check migration account visibility before retrying")
	}
	if found {
		return errors.New("deploy-up: unexpected trigger on a required table; preserve existing objects and review before retrying")
	}
	return nil
}

// Require the transactional tables used by the staged migrations and the API,
// including its identity, file provenance and profile data.
// The migration SQL and the runbook still handle per-version validation.
func checkDeployedSchema(ctx context.Context, db *sql.DB, tables []string) error {
	placeholders, args := tableQueryArguments(tables)
	var compatible bool
	err := db.QueryRowContext(ctx, `SELECT
		(SELECT COUNT(*) FROM information_schema.tables
		 WHERE BINARY table_schema=BINARY DATABASE() AND table_type='BASE TABLE' AND engine='InnoDB'
		   AND BINARY table_name IN (`+placeholders+`)) = ?
		AND (SELECT COUNT(*) FROM information_schema.columns
		 WHERE BINARY table_schema=BINARY DATABASE() AND BINARY table_name='files' AND is_nullable='YES'
		   AND extra='' AND column_default IS NULL AND generation_expression=''
		   AND ((column_name IN ('kindergarten_id','source_contact_id','source_identity_id','source_member_version')
		         AND column_type='bigint unsigned')
		     OR (column_name='source_role' AND column_type='varchar(16)' AND collation_name='ascii_bin'))) = 5
		AND (SELECT COUNT(*) FROM information_schema.columns
		 WHERE BINARY table_schema=BINARY DATABASE() AND BINARY table_name='dedicated_user_profiles'
		   AND column_name IN ('nickname','gender','avatar') AND is_nullable='NO') = 3`,
		append(args, len(tables))...).Scan(&compatible)
	if err != nil {
		return errUnreadableDeployedSchema
	}
	if !compatible {
		return errInconsistentDeployedSchema
	}
	return checkDedicatedContract(ctx, db)
}
