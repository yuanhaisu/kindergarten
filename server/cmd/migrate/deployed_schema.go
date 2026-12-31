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
	Name    string
	Columns string
}

func tableWithKeys(name, columns string, indexes ...requiredIndex) requiredTable {
	return requiredTable{Name: name, Columns: strings.Fields(columns), Indexes: indexes}
}

// Cover the fields and uniqueness used by the dedicated application. Keep
// type, default, and foreign-key validation in the published migrations.
var requiredDedicatedTables = []requiredTable{
	// 12 and 13: global AppID ownership and one identity per app and account.
	tableWithKeys("clients", "id created_at updated_at deleted_at app_id role scope_kind scope_id status release_version credential_ref",
		requiredIndex{"PRIMARY", "id"}, requiredIndex{"uk_clients_app_id", "app_id"}),
	tableWithKeys("user_identities", "id created_at updated_at user_id app_id open_id union_id",
		requiredIndex{"PRIMARY", "id"}, requiredIndex{"uk_user_identities_app_open", "app_id,open_id"},
		requiredIndex{"uk_user_identities_user_app", "user_id,app_id"}),
	// 26: one registry per garden and one endpoint per role.
	tableWithKeys("miniapp_pairs", "kindergarten_id revision business_open created_at updated_at",
		requiredIndex{"PRIMARY", "kindergarten_id"}),
	tableWithKeys("miniapp_endpoints", `client_id kindergarten_id role name suspended auth_version credential_version
		verified_at review_ref brand_version build_sha256 rollback_version`,
		requiredIndex{"PRIMARY", "client_id"}, requiredIndex{"uk_endpoint_role", "kindergarten_id,role"}),
	// 27: retain the global login constraint and enforce per-garden assignments.
	tableWithKeys("users", "phone_active",
		requiredIndex{"uk_users_phone_active", "phone_active"}),
	tableWithKeys("dedicated_contacts", "id kindergarten_id role user_id phone auth_version active confirmed active_phone",
		requiredIndex{"PRIMARY", "id"}, requiredIndex{"uk_dedicated_member", "kindergarten_id,role,user_id"},
		requiredIndex{"uk_dedicated_phone", "kindergarten_id,role,active_phone"}),
	tableWithKeys("dedicated_contact_history", "kindergarten_id role phone",
		requiredIndex{"PRIMARY", "kindergarten_id,role,phone"}),
	tableWithKeys("dedicated_member_revisions", "kindergarten_id role user_id auth_version",
		requiredIndex{"PRIMARY", "kindergarten_id,role,user_id"}),
	// 28: versioned credential and release evidence.
	tableWithKeys("miniapp_verifications", "client_id credential_version fingerprint",
		requiredIndex{"PRIMARY", "client_id"}),
	tableWithKeys("miniapp_releases", "client_id release_version receipt_digest served pending_upgrade_digest created_at",
		requiredIndex{"PRIMARY", "client_id,release_version"}),
	// 29: one binding receipt per identity and consent per identity/policy.
	tableWithKeys("miniapp_bindings", `identity_id kindergarten_id role source_user_id target_user_id application_version
		contact_id member_version request_digest created_at`, requiredIndex{"PRIMARY", "identity_id"}),
	tableWithKeys("miniapp_consents", "identity_id kindergarten_id role policy_version actor_id consented_at",
		requiredIndex{"PRIMARY", "identity_id,kindergarten_id,role,policy_version"}),
	// 30: one active dispatch per notice.
	tableWithKeys("miniapp_notice_dispatches", "id kindergarten_id notice_id actor_id origin proof state reason created_at updated_at active_notice_id",
		requiredIndex{"PRIMARY", "id"}, requiredIndex{"uq_dispatch_active", "active_notice_id"}),
	// The existing schema check covers 31 provenance and the 32 profile key.
}

func checkDedicatedContract(ctx context.Context, db *sql.DB) error {
	required, err := json.Marshal(requiredDedicatedTables)
	if err != nil {
		return errors.New("deploy-up: cannot prepare the database structure check")
	}
	// Read metadata only. Invisible required columns and keys fail the same
	// way as missing ones, so a restricted account cannot assume they exist.
	// Match full index columns in order. Reject embedded separators and
	// GROUP_CONCAT truncation so an incorrect index cannot match the list.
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
		WHERE actual.column_name IS NULL
	) AND NOT EXISTS (
		SELECT 1 FROM JSON_TABLE(?, '$[*]' COLUMNS (
			wanted_table VARCHAR(64) PATH '$.Name',
			NESTED PATH '$.Indexes[*]' COLUMNS (
				wanted_index VARCHAR(64) PATH '$.Name', wanted_columns VARCHAR(256) PATH '$.Columns'
			)
		)) AS wanted
		LEFT JOIN (
			SELECT BINARY table_name AS table_name, BINARY index_name AS index_name,
			       GROUP_CONCAT(column_name ORDER BY seq_in_index) AS indexed_columns
			FROM information_schema.statistics
			WHERE BINARY table_schema=BINARY DATABASE() AND non_unique=0
			GROUP BY BINARY table_name, BINARY index_name
			HAVING COUNT(*)=COUNT(column_name) AND COUNT(sub_part)=0 AND COUNT(expression)=0
			   AND MAX(INSTR(column_name, ','))=0
			   AND OCTET_LENGTH(indexed_columns)=SUM(OCTET_LENGTH(column_name))+COUNT(*)-1
		) AS actual
		  ON actual.table_name=BINARY wanted.wanted_table
		 AND actual.index_name=BINARY wanted.wanted_index
		 AND BINARY actual.indexed_columns=BINARY wanted.wanted_columns
		WHERE actual.index_name IS NULL
	)`, string(required), string(required)).Scan(&compatible)
	if err != nil {
		return errors.New("deploy-up: cannot inspect database structure; check migration account visibility before retrying")
	}
	if !compatible {
		return errors.New("deploy-up: required database structure is missing or inconsistent; follow deployment runbook §1.2 and preserve the ledger")
	}
	return checkGeneratedKeys(ctx, db)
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
