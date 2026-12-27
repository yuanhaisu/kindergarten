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
  IF COALESCE((SELECT GROUP_CONCAT(CONCAT(column_name, ':', column_type) ORDER BY ordinal_position)
      FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='miniapp_pairs'
      AND is_nullable='NO'),'') <>
      'kindergarten_id:bigint unsigned,revision:bigint unsigned,business_open:tinyint(1),created_at:datetime(3),updated_at:datetime(3)'
    OR COALESCE((SELECT GROUP_CONCAT(CONCAT(column_name, ':', column_type) ORDER BY ordinal_position)
      FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='miniapp_endpoints'
      AND IF(column_name='verified_at',is_nullable='YES',is_nullable='NO')),'') <>
      'client_id:bigint unsigned,kindergarten_id:bigint unsigned,role:varchar(16),name:varchar(64),suspended:tinyint(1),auth_version:bigint unsigned,credential_version:bigint unsigned,verified_at:datetime(3),review_ref:varchar(128),brand_version:varchar(64),build_sha256:char(64),rollback_version:varchar(64)'
    OR COALESCE((SELECT GROUP_CONCAT(CONCAT(table_name, '.', index_name, '.', column_name) ORDER BY table_name,index_name,seq_in_index)
      FROM information_schema.statistics WHERE table_schema=DATABASE()
      AND table_name IN ('miniapp_pairs','miniapp_endpoints') AND non_unique=0 AND sub_part IS NULL),'') <>
      'miniapp_endpoints.PRIMARY.client_id,miniapp_endpoints.uk_endpoint_role.kindergarten_id,miniapp_endpoints.uk_endpoint_role.role,miniapp_pairs.PRIMARY.kindergarten_id'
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
    OR NOT EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE table_schema=DATABASE()
      AND table_name='miniapp_endpoints' AND constraint_name='chk_endpoint_role' AND constraint_type='CHECK' AND enforced='YES')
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
