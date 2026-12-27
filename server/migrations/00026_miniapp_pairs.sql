-- +goose NO TRANSACTION
-- +goose Up
-- Never adopt a legacy enabled client as part of a new dedicated pair.
DROP PROCEDURE IF EXISTS kg_check_pair_registry;
-- +goose StatementBegin
CREATE PROCEDURE kg_check_pair_registry()
BEGIN
  IF EXISTS (SELECT 1 FROM clients WHERE deleted_at IS NULL AND status='enabled' AND scope_kind <> 'shared') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Resolve unregistered non-shared clients before enabling the pair registry';
  END IF;
END
-- +goose StatementEnd
CALL kg_check_pair_registry();
DROP PROCEDURE kg_check_pair_registry;

CREATE TABLE IF NOT EXISTS miniapp_pairs (
  kindergarten_id BIGINT UNSIGNED NOT NULL,
  revision BIGINT UNSIGNED NOT NULL,
  business_open BOOLEAN NOT NULL DEFAULT FALSE,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  PRIMARY KEY (kindergarten_id),
  CONSTRAINT fk_pair_kindergarten FOREIGN KEY (kindergarten_id) REFERENCES kindergartens(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS miniapp_endpoints (
  client_id BIGINT UNSIGNED NOT NULL,
  kindergarten_id BIGINT UNSIGNED NOT NULL,
  role VARCHAR(16) NOT NULL,
  name VARCHAR(64) NOT NULL,
  suspended BOOLEAN NOT NULL DEFAULT FALSE,
  auth_version BIGINT UNSIGNED NOT NULL DEFAULT 1,
  credential_version BIGINT UNSIGNED NOT NULL DEFAULT 0,
  verified_at DATETIME(3) NULL,
  review_ref VARCHAR(128) NOT NULL DEFAULT '',
  brand_version VARCHAR(64) NOT NULL DEFAULT '',
  build_sha256 CHAR(64) NOT NULL DEFAULT '',
  rollback_version VARCHAR(64) NOT NULL DEFAULT '',
  PRIMARY KEY (client_id),
  UNIQUE KEY uk_endpoint_role (kindergarten_id, role),
  CONSTRAINT chk_endpoint_role CHECK (role IN ('teacher','parent')),
  CONSTRAINT fk_endpoint_pair FOREIGN KEY (kindergarten_id) REFERENCES miniapp_pairs(kindergarten_id) ON DELETE CASCADE,
  CONSTRAINT fk_endpoint_client FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- An interrupted or manually prepared schema must not turn IF NOT EXISTS
-- into an unconditional successful migration.
DROP PROCEDURE IF EXISTS kg_validate_pair_registry;
-- +goose StatementBegin
CREATE PROCEDURE kg_validate_pair_registry()
BEGIN
  -- Count all rows before matching exact definitions. Filtering only matching
  -- columns or key segments would silently accept extra nullable or prefix parts.
  IF (SELECT COUNT(*) FROM information_schema.tables
      WHERE table_schema=DATABASE() AND table_name IN ('miniapp_pairs','miniapp_endpoints')
        AND table_type='BASE TABLE' AND engine='InnoDB' AND table_collation='utf8mb4_0900_ai_ci') <> 2
    OR (SELECT COUNT(*) FROM information_schema.columns
      WHERE table_schema=DATABASE() AND table_name IN ('miniapp_pairs','miniapp_endpoints')) <> 17
    OR (SELECT COUNT(*) FROM information_schema.columns c JOIN (
        SELECT 'miniapp_pairs' tbl, 1 pos, 'kindergarten_id' col, 'bigint unsigned' typ, NULL def
        UNION ALL SELECT 'miniapp_pairs', 2, 'revision', 'bigint unsigned', NULL
        UNION ALL SELECT 'miniapp_pairs', 3, 'business_open', 'tinyint(1)', '0'
        UNION ALL SELECT 'miniapp_pairs', 4, 'created_at', 'datetime(3)', NULL
        UNION ALL SELECT 'miniapp_pairs', 5, 'updated_at', 'datetime(3)', NULL
        UNION ALL SELECT 'miniapp_endpoints', 1, 'client_id', 'bigint unsigned', NULL
        UNION ALL SELECT 'miniapp_endpoints', 2, 'kindergarten_id', 'bigint unsigned', NULL
        UNION ALL SELECT 'miniapp_endpoints', 3, 'role', 'varchar(16)', NULL
        UNION ALL SELECT 'miniapp_endpoints', 4, 'name', 'varchar(64)', NULL
        UNION ALL SELECT 'miniapp_endpoints', 5, 'suspended', 'tinyint(1)', '0'
        UNION ALL SELECT 'miniapp_endpoints', 6, 'auth_version', 'bigint unsigned', '1'
        UNION ALL SELECT 'miniapp_endpoints', 7, 'credential_version', 'bigint unsigned', '0'
        UNION ALL SELECT 'miniapp_endpoints', 8, 'verified_at', 'datetime(3)', NULL
        UNION ALL SELECT 'miniapp_endpoints', 9, 'review_ref', 'varchar(128)', ''
        UNION ALL SELECT 'miniapp_endpoints', 10, 'brand_version', 'varchar(64)', ''
        UNION ALL SELECT 'miniapp_endpoints', 11, 'build_sha256', 'char(64)', ''
        UNION ALL SELECT 'miniapp_endpoints', 12, 'rollback_version', 'varchar(64)', ''
      ) expected ON CAST(c.table_name AS BINARY)=expected.tbl AND c.ordinal_position=expected.pos
        AND CAST(c.column_name AS BINARY)=expected.col AND CAST(c.column_type AS BINARY)=expected.typ
        AND (CAST(c.column_default AS BINARY) <=> CAST(expected.def AS BINARY))
      WHERE c.table_schema=DATABASE() AND c.is_nullable=IF(expected.col='verified_at','YES','NO')
        AND c.extra='' AND c.generation_expression=''
        AND IF(c.data_type IN ('char','varchar'),
          c.character_set_name='utf8mb4' AND c.collation_name='utf8mb4_0900_ai_ci',
          c.character_set_name IS NULL AND c.collation_name IS NULL)) <> 17
    -- A trigger can rewrite the closed defaults. A functional key may reject
    -- otherwise valid values. Ordinary non-unique indexes are harmless.
    OR EXISTS (SELECT 1 FROM information_schema.triggers WHERE event_object_schema=DATABASE()
      AND event_object_table IN ('miniapp_pairs','miniapp_endpoints'))
    OR EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE()
      AND table_name IN ('miniapp_pairs','miniapp_endpoints') AND expression IS NOT NULL)
    OR (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE()
      AND table_name IN ('miniapp_pairs','miniapp_endpoints') AND non_unique=0) <> 4
    OR (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE()
      AND non_unique=0 AND index_type='BTREE' AND is_visible='YES' AND collation='A'
      AND sub_part IS NULL AND expression IS NULL
      AND ((table_name='miniapp_pairs' AND index_name='PRIMARY' AND seq_in_index=1 AND column_name='kindergarten_id')
        OR (table_name='miniapp_endpoints' AND index_name='PRIMARY' AND seq_in_index=1 AND column_name='client_id')
        OR (table_name='miniapp_endpoints' AND index_name='uk_endpoint_role'
          AND ((seq_in_index=1 AND column_name='kindergarten_id') OR (seq_in_index=2 AND column_name='role'))))) <> 4
    -- Two primary keys, one unique key, three foreign keys and one enabled
    -- CHECK. Ignore unrelated tables, including preserved recovery fixtures.
    OR (SELECT COUNT(*) FROM information_schema.table_constraints WHERE table_schema=DATABASE()
      AND table_name IN ('miniapp_pairs','miniapp_endpoints')) <> 7
    -- Reject extra columns in a composite key as well as a same-named key
    -- pointing at a different local column, target column or database.
    OR (SELECT COUNT(*) FROM information_schema.key_column_usage
      WHERE table_schema=DATABASE() AND table_name IN ('miniapp_pairs','miniapp_endpoints')
      AND referenced_table_name IS NOT NULL) <> 3
    OR (SELECT COUNT(*) FROM information_schema.referential_constraints r
      JOIN information_schema.key_column_usage k ON k.constraint_schema=r.constraint_schema
        AND k.table_schema=r.constraint_schema AND k.table_name=r.table_name AND k.constraint_name=r.constraint_name
        AND k.referenced_table_schema=r.unique_constraint_schema AND k.referenced_table_name=r.referenced_table_name
      WHERE r.constraint_schema=DATABASE() AND k.referenced_table_schema=DATABASE()
        AND k.ordinal_position=1 AND k.position_in_unique_constraint=1 AND r.update_rule IN ('RESTRICT','NO ACTION')
        AND ((r.table_name='miniapp_pairs' AND r.constraint_name='fk_pair_kindergarten' AND r.delete_rule='RESTRICT'
          AND k.column_name='kindergarten_id' AND k.referenced_table_name='kindergartens' AND k.referenced_column_name='id')
        OR (r.table_name='miniapp_endpoints' AND r.constraint_name='fk_endpoint_pair' AND r.delete_rule='CASCADE'
          AND k.column_name='kindergarten_id' AND k.referenced_table_name='miniapp_pairs' AND k.referenced_column_name='kindergarten_id')
        OR (r.table_name='miniapp_endpoints' AND r.constraint_name='fk_endpoint_client' AND r.delete_rule='RESTRICT'
          AND k.column_name='client_id' AND k.referenced_table_name='clients' AND k.referenced_column_name='id'))) <> 3
    OR NOT EXISTS (SELECT 1 FROM information_schema.table_constraints t
      JOIN information_schema.check_constraints c ON c.constraint_schema=t.constraint_schema AND c.constraint_name=t.constraint_name
      WHERE t.table_schema=DATABASE() AND t.constraint_schema=DATABASE() AND t.table_name='miniapp_endpoints'
        AND t.constraint_name='chk_endpoint_role' AND t.constraint_type='CHECK' AND t.enforced='YES'
        -- Compare MySQL's canonical predicate byte for byte. Only unescape
        -- metadata quoting, never fold case or spaces inside the role literals.
        AND CAST(REPLACE(c.check_clause,CONCAT(CHAR(92),CHAR(39)),CHAR(39)) AS BINARY)
          = '(`role` in (_utf8mb4''teacher'',_utf8mb4''parent''))')
  THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Dedicated registry shape mismatch. Preserve old data and review the schema before retrying';
  END IF;
END
-- +goose StatementEnd
CALL kg_validate_pair_registry();
DROP PROCEDURE kg_validate_pair_registry;

-- +goose Down
-- Existing deployments must keep registry, ownership and audit history.
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Dedicated application identities require a compatible service and forward migration';
