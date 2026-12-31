package main

import (
	"context"
	"database/sql"
	"errors"

	"github.com/pressly/goose/v3"

	"kindergarten-server/migrations"
)

func deploymentVersion(ctx context.Context, db *sql.DB) (int64, error) {
	history, err := readMigrationHistory(ctx, db)
	if missingMigrationHistory(err) {
		return 0, checkEmptyDeploymentSchema(ctx, db, false)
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
	current := history[0].Version
	if current == 0 {
		return 0, checkEmptyDeploymentSchema(ctx, db, true)
	}
	if current < stagedMigrationEnd {
		return 0, errors.New("deploy-up: staged upgrade required; follow deployment runbook §1.2 and use up-to for each approved step")
	}
	if err := requireTriggerVisibility(ctx, db, []string{goose.TableName()}); err != nil {
		return 0, err
	}
	if err := checkMigrationLedger(ctx, db); err != nil {
		return 0, err
	}
	return current, checkDeployedSchema(ctx, db)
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
	// Goose creates its ledger or applies the first sixteen migrations.
	var binlog, trusted bool
	if err := db.QueryRowContext(ctx, "SELECT @@GLOBAL.log_bin, @@GLOBAL.log_bin_trust_function_creators").
		Scan(&binlog, &trusted); err != nil {
		return errors.New("deploy-up: cannot check binary logging policy for initial triggers")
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
		 AND BINARY table_name=? AND table_type='BASE TABLE'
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

// Require the physical tables used by the staged migrations and the API,
// including its identity, file provenance and profile data.
// The migration SQL and the runbook still handle per-version validation.
func checkDeployedSchema(ctx context.Context, db *sql.DB) error {
	var compatible bool
	err := db.QueryRowContext(ctx, `SELECT
		(SELECT COUNT(*) FROM information_schema.tables
		 WHERE BINARY table_schema=BINARY DATABASE() AND table_type='BASE TABLE' AND BINARY table_name IN (
		   ?, 'kindergartens', 'users', 'clients', 'user_identities', 'miniapp_pairs', 'miniapp_endpoints',
		   'dedicated_contacts', 'dedicated_contact_history', 'dedicated_member_revisions',
		   'miniapp_verifications', 'miniapp_releases', 'miniapp_bindings', 'miniapp_consents',
		   'miniapp_notice_dispatches', 'files', 'dedicated_user_profiles')) = 17
		AND (SELECT COUNT(*) FROM information_schema.columns
		 WHERE BINARY table_schema=BINARY DATABASE() AND BINARY table_name='files' AND is_nullable='YES'
		   AND ((column_name IN ('kindergarten_id','source_contact_id','source_identity_id','source_member_version')
		         AND column_type='bigint unsigned')
		     OR (column_name='source_role' AND column_type='varchar(16)' AND collation_name='ascii_bin'))) = 5
		AND (SELECT COUNT(*) FROM information_schema.columns
		 WHERE BINARY table_schema=BINARY DATABASE() AND BINARY table_name='dedicated_user_profiles'
		   AND column_name IN ('nickname','gender','avatar') AND is_nullable='NO') = 3
		AND (SELECT COUNT(*) FROM information_schema.statistics
		 WHERE BINARY table_schema=BINARY DATABASE() AND BINARY table_name='files'
		   AND index_name='idx_files_media_source') = 1
		AND EXISTS (SELECT 1 FROM information_schema.statistics
		 WHERE BINARY table_schema=BINARY DATABASE() AND BINARY table_name='files'
		   AND index_name='idx_files_media_source' AND column_name='file_url' AND non_unique=1
		   AND sub_part IS NULL AND index_type='BTREE' AND is_visible='YES')
		AND (SELECT COUNT(*) FROM information_schema.statistics
		 WHERE BINARY table_schema=BINARY DATABASE() AND BINARY table_name='dedicated_user_profiles'
		   AND (non_unique=0 OR expression IS NOT NULL)) = 6
		AND COALESCE((SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index) FROM information_schema.statistics
		 WHERE BINARY table_schema=BINARY DATABASE() AND BINARY table_name='dedicated_user_profiles'
		   AND index_name='PRIMARY' AND sub_part IS NULL AND index_type='BTREE' AND is_visible='YES'), '')
		 = 'kindergarten_id,user_id,source_role,identity_id,contact_id,member_version'`, goose.TableName()).Scan(&compatible)
	if err != nil {
		return errors.New("deploy-up: cannot inspect database structure; check migration account visibility before retrying")
	}
	if !compatible {
		return errors.New("deploy-up: required database structure is missing or inconsistent; follow deployment runbook §1.2 and preserve the ledger")
	}
	return checkDedicatedContract(ctx, db)
}
