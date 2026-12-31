package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"
)

type requiredTable struct {
	Name    string
	Columns []string
	Indexes []requiredIndex
}

type requiredIndex struct {
	Name      string
	Columns   string
	NonUnique bool
}

func tableWithKeys(name, columns string, indexes ...requiredIndex) requiredTable {
	return requiredTable{Name: name, Columns: strings.Fields(columns), Indexes: indexes}
}

// Cover the fields and exact unique keys used by the dedicated application,
// together with the lookup indexes required by migrations 30 and 31.
var requiredDedicatedTables = []requiredTable{
	// 12 and 13: global AppID ownership and one identity per app and account.
	tableWithKeys("clients", "id created_at updated_at deleted_at app_id role scope_kind scope_id status release_version credential_ref",
		requiredIndex{Name: "PRIMARY", Columns: "id"}, requiredIndex{Name: "uk_clients_app_id", Columns: "app_id"}),
	tableWithKeys("user_identities", "id created_at updated_at user_id app_id open_id union_id",
		requiredIndex{Name: "PRIMARY", Columns: "id"}, requiredIndex{Name: "uk_user_identities_app_open", Columns: "app_id,open_id"},
		requiredIndex{Name: "uk_user_identities_user_app", Columns: "user_id,app_id"}),
	// 26: one registry per garden and one endpoint per role.
	tableWithKeys("miniapp_pairs", "kindergarten_id revision business_open created_at updated_at",
		requiredIndex{Name: "PRIMARY", Columns: "kindergarten_id"}),
	tableWithKeys("miniapp_endpoints", `client_id kindergarten_id role name suspended auth_version credential_version
		verified_at review_ref brand_version build_sha256 rollback_version`,
		requiredIndex{Name: "PRIMARY", Columns: "client_id"}, requiredIndex{Name: "uk_endpoint_role", Columns: "kindergarten_id,role"}),
	// 1, 13 and 15 define the live global account keys. Migration 27 uses
	// them alongside the separate per-garden assignments.
	tableWithKeys("users", "id phone deleted_at phone_active",
		requiredIndex{Name: "PRIMARY", Columns: "id"}, requiredIndex{Name: "uk_users_phone_active", Columns: "phone_active"}),
	tableWithKeys("dedicated_contacts", "id kindergarten_id role user_id phone auth_version active confirmed active_phone",
		requiredIndex{Name: "PRIMARY", Columns: "id"}, requiredIndex{Name: "uk_dedicated_member", Columns: "kindergarten_id,role,user_id"},
		requiredIndex{Name: "uk_dedicated_phone", Columns: "kindergarten_id,role,active_phone"}),
	tableWithKeys("dedicated_contact_history", "kindergarten_id role phone",
		requiredIndex{Name: "PRIMARY", Columns: "kindergarten_id,role,phone"}),
	tableWithKeys("dedicated_member_revisions", "kindergarten_id role user_id auth_version",
		requiredIndex{Name: "PRIMARY", Columns: "kindergarten_id,role,user_id"}),
	// 28: versioned credential and release evidence.
	tableWithKeys("miniapp_verifications", "client_id credential_version fingerprint",
		requiredIndex{Name: "PRIMARY", Columns: "client_id"}),
	tableWithKeys("miniapp_releases", "client_id release_version receipt_digest served pending_upgrade_digest created_at",
		requiredIndex{Name: "PRIMARY", Columns: "client_id,release_version"}),
	// 29: one binding receipt per identity and consent per identity/policy.
	tableWithKeys("miniapp_bindings", `identity_id kindergarten_id role source_user_id target_user_id application_version
		contact_id member_version request_digest created_at`, requiredIndex{Name: "PRIMARY", Columns: "identity_id"}),
	tableWithKeys("miniapp_consents", "identity_id kindergarten_id role policy_version actor_id consented_at",
		requiredIndex{Name: "PRIMARY", Columns: "identity_id,kindergarten_id,role,policy_version"}),
	// 30: one active dispatch per notice.
	tableWithKeys("miniapp_notice_dispatches", "id kindergarten_id notice_id actor_id origin proof state reason created_at updated_at active_notice_id",
		requiredIndex{Name: "PRIMARY", Columns: "id"}, requiredIndex{Name: "uq_dispatch_active", Columns: "active_notice_id"},
		requiredIndex{Name: "idx_dispatch_history", Columns: "kindergarten_id,notice_id,id", NonUnique: true}),
	// 31 and 32: media source lookup and one profile per assignment.
	tableWithKeys("files", "id user_id deleted_at file_url thumb_url file_type biz_type kindergarten_id source_role source_identity_id source_contact_id source_member_version",
		requiredIndex{Name: "PRIMARY", Columns: "id"}, requiredIndex{Name: "idx_files_media_source", Columns: "file_url", NonUnique: true}),
	tableWithKeys("dedicated_user_profiles", "kindergarten_id user_id source_role identity_id contact_id member_version nickname gender avatar",
		requiredIndex{Name: "PRIMARY", Columns: "kindergarten_id,user_id,source_role,identity_id,contact_id,member_version"}),
}

// Migrations 26, 28 and 30–32 exclude expression indexes even if non-unique.
var noFunctionalIndexes = map[string]bool{
	"miniapp_pairs":             true,
	"miniapp_endpoints":         true,
	"miniapp_verifications":     true,
	"miniapp_releases":          true,
	"miniapp_notice_dispatches": true,
	"files":                     true,
	"dedicated_user_profiles":   true,
}

var (
	errUnreadableDeployedSchema   = errors.New("deploy-up: cannot inspect database structure; check migration account visibility before retrying")
	errInconsistentDeployedSchema = errors.New("deploy-up: required database structure is missing or inconsistent; follow deployment runbook §1.2 and preserve the ledger")
)

func checkDedicatedContract(ctx context.Context, db *sql.DB) error {
	required, err := json.Marshal(requiredDedicatedTables)
	if err != nil {
		return errors.New("deploy-up: cannot prepare the database structure check")
	}
	// The column and index metadata must be visible to the migration account.
	var compatible bool
	err = db.QueryRowContext(ctx, `SELECT NOT EXISTS (
		SELECT 1 FROM JSON_TABLE(?, '$[*]' COLUMNS (
			wanted_table VARCHAR(64) PATH '$.Name',
			NESTED PATH '$.Columns[*]' COLUMNS (wanted_column VARCHAR(64) PATH '$')
		)) AS wanted
		LEFT JOIN information_schema.columns AS actual
		  ON BINARY actual.table_schema=BINARY DATABASE()
		 AND BINARY actual.table_name=BINARY wanted.wanted_table
		 AND BINARY actual.column_name=BINARY wanted.wanted_column
		 AND actual.extra NOT LIKE '%INVISIBLE%'
		WHERE actual.column_name IS NULL
	)`, string(required)).Scan(&compatible)
	if err != nil {
		return errUnreadableDeployedSchema
	}
	if !compatible {
		return errInconsistentDeployedSchema
	}
	if err := checkDedicatedIndexes(ctx, db, string(required)); err != nil {
		return err
	}
	return checkGeneratedKeys(ctx, db)
}

// MySQL upserts may match any unique key, and extra unique keys can also
// reject valid inserts. Match every ordered part of the allowed keys.
func checkDedicatedIndexes(ctx context.Context, db *sql.DB, required string) error {
	type indexID struct{ table, name string }
	type indexMatch struct {
		columns   []string
		nonUnique bool
		matched   int
	}
	expected := make(map[indexID]*indexMatch)
	for _, table := range requiredDedicatedTables {
		for _, index := range table.Indexes {
			expected[indexID{table.Name, index.Name}] = &indexMatch{
				columns: strings.Split(index.Columns, ","), nonUnique: index.NonUnique,
			}
		}
	}
	// The three generated keys are intentionally nullable and are checked
	// separately. All other parts of the required unique keys are NOT NULL.
	rows, err := db.QueryContext(ctx, `SELECT table_name, index_name, seq_in_index,
		COALESCE(column_name, ''), non_unique,
		COALESCE(sub_part IS NULL AND expression IS NULL AND index_type='BTREE' AND is_visible='YES' AND collation='A'
		  AND (non_unique=1 OR nullable='' OR column_name IN ('phone_active','active_phone','active_notice_id')), FALSE),
		expression IS NOT NULL
		FROM information_schema.statistics
		WHERE BINARY table_schema=BINARY DATABASE() AND BINARY table_name IN (
			SELECT BINARY wanted_table FROM JSON_TABLE(?, '$[*]' COLUMNS (wanted_table VARCHAR(64) PATH '$.Name')) AS wanted
		)
		ORDER BY BINARY table_name, BINARY index_name, seq_in_index`, required)
	if err != nil {
		return errUnreadableDeployedSchema
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var id indexID
		var position int
		var column string
		var nonUnique, valid, functional bool
		if err := rows.Scan(&id.table, &id.name, &position, &column, &nonUnique, &valid, &functional); err != nil {
			return errUnreadableDeployedSchema
		}
		match := expected[id]
		if match == nil {
			if !nonUnique || (functional && noFunctionalIndexes[id.table]) {
				return errInconsistentDeployedSchema
			}
			continue
		}
		if !valid || nonUnique != match.nonUnique || position != match.matched+1 ||
			match.matched == len(match.columns) || column != match.columns[match.matched] {
			return errInconsistentDeployedSchema
		}
		match.matched++
	}
	if rows.Err() != nil {
		return errUnreadableDeployedSchema
	}
	for _, match := range expected {
		if match.matched != len(match.columns) {
			return errInconsistentDeployedSchema
		}
	}
	return nil
}

// The unique indexes can remain intact even when their generated keys no
// longer cover active accounts, contacts or queued notices. Check the same
// eligibility rules as migrations 13, 27 and 30 before accepting the ledger.
func checkGeneratedKeys(ctx context.Context, db *sql.DB) error {
	unreadable := errors.New("deploy-up: cannot inspect generated keys; check migration account visibility before retrying")
	inconsistent := errors.New("deploy-up: required database structure is missing or inconsistent; review generated keys and preserve the ledger")
	rows, err := db.QueryContext(ctx, `SELECT table_name, generation_expression FROM information_schema.columns
		WHERE BINARY table_schema=BINARY DATABASE() AND extra='STORED GENERATED' AND is_nullable='YES'
		  AND ((BINARY table_name='users' AND BINARY column_name='phone_active' AND column_type='varchar(20)')
		    OR (BINARY table_name='dedicated_contacts' AND BINARY column_name='active_phone'
		        AND column_type='varchar(11)' AND collation_name='ascii_bin')
		    OR (BINARY table_name='miniapp_notice_dispatches' AND BINARY column_name='active_notice_id'
		        AND column_type='bigint unsigned'))`)
	if err != nil {
		return unreadable
	}
	defer func() { _ = rows.Close() }()

	want := map[string]string{
		"users":                     "if(((`deleted_at` is null) and (`phone` <> _utf8mb4'')),`phone`,NULL)",
		"dedicated_contacts":        "if(`active`,`phone`,NULL)",
		"miniapp_notice_dispatches": "if((`state` = _ascii'queued'),`notice_id`,NULL)",
	}
	for rows.Next() {
		var table, expr string
		if err := rows.Scan(&table, &expr); err != nil {
			return unreadable
		}
		// MySQL may escape the quote delimiters. Preserve case and all
		// whitespace within literals, in particular the exact queue state.
		expected, ok := want[table]
		if !ok || strings.ReplaceAll(expr, `\'`, "'") != expected {
			return inconsistent
		}
		delete(want, table)
	}
	if rows.Err() != nil {
		return unreadable
	}
	if len(want) != 0 {
		return inconsistent
	}
	return nil
}
