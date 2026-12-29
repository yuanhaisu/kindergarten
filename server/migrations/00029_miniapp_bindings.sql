-- +goose NO TRANSACTION
-- +goose Up
-- No foreign key to the live identity or account. A later unlink must not
-- remove a binding receipt or transfer prior consent to a new identity.
CREATE TABLE IF NOT EXISTS miniapp_bindings (
  identity_id BIGINT UNSIGNED NOT NULL,
  kindergarten_id BIGINT UNSIGNED NOT NULL,
  role VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  source_user_id BIGINT UNSIGNED NOT NULL,
  target_user_id BIGINT UNSIGNED NOT NULL,
  application_version BIGINT UNSIGNED NOT NULL,
  contact_id BIGINT UNSIGNED NOT NULL,
  member_version BIGINT UNSIGNED NOT NULL,
  request_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (identity_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS miniapp_consents (
  identity_id BIGINT UNSIGNED NOT NULL,
  kindergarten_id BIGINT UNSIGNED NOT NULL,
  role VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  policy_version VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  consented_at DATETIME(3) NOT NULL,
  PRIMARY KEY (identity_id, kindergarten_id, role, policy_version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

DROP PROCEDURE IF EXISTS kg_check_miniapp_bindings;
-- +goose StatementBegin
CREATE PROCEDURE kg_check_miniapp_bindings()
BEGIN
  IF (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()
      AND table_name IN ('miniapp_bindings','miniapp_consents') AND engine='InnoDB'
      AND table_collation='utf8mb4_0900_ai_ci')<>2
    OR EXISTS (SELECT 1 FROM information_schema.triggers WHERE event_object_schema=DATABASE()
      AND event_object_table IN ('miniapp_bindings','miniapp_consents'))
    OR EXISTS (SELECT 1 FROM information_schema.table_constraints WHERE table_schema=DATABASE()
      AND table_name IN ('miniapp_bindings','miniapp_consents') AND constraint_type='CHECK')
    OR (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE()
      AND table_name IN ('miniapp_bindings','miniapp_consents'))<>16
    OR COALESCE((SELECT GROUP_CONCAT(CONCAT(column_name,':',column_type) ORDER BY ordinal_position)
      FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='miniapp_bindings'
      AND is_nullable='NO' AND column_default IS NULL AND extra='' AND (column_name NOT IN ('role','request_digest') OR collation_name='ascii_bin')),'') <>
      'identity_id:bigint unsigned,kindergarten_id:bigint unsigned,role:varchar(16),source_user_id:bigint unsigned,target_user_id:bigint unsigned,application_version:bigint unsigned,contact_id:bigint unsigned,member_version:bigint unsigned,request_digest:char(64),created_at:datetime(3)'
    OR COALESCE((SELECT GROUP_CONCAT(CONCAT(column_name,':',column_type) ORDER BY ordinal_position)
      FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='miniapp_consents'
      AND is_nullable='NO' AND column_default IS NULL AND extra='' AND (column_name NOT IN ('role','policy_version') OR collation_name='ascii_bin')),'') <>
      'identity_id:bigint unsigned,kindergarten_id:bigint unsigned,role:varchar(16),policy_version:varchar(32),actor_id:bigint unsigned,consented_at:datetime(3)'
    OR COALESCE((SELECT GROUP_CONCAT(CONCAT(table_name,'.',column_name) ORDER BY table_name,seq_in_index)
      FROM information_schema.statistics WHERE table_schema=DATABASE()
      AND table_name IN ('miniapp_bindings','miniapp_consents') AND index_name='PRIMARY' AND non_unique=0 AND index_type='BTREE' AND sub_part IS NULL),'') <>
      'miniapp_bindings.identity_id,miniapp_consents.identity_id,miniapp_consents.kindergarten_id,miniapp_consents.role,miniapp_consents.policy_version'
    OR EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE()
      AND table_name IN ('miniapp_bindings','miniapp_consents') AND non_unique=0 AND (index_name<>'PRIMARY' OR sub_part IS NOT NULL OR column_name IS NULL))
    OR EXISTS (SELECT 1 FROM information_schema.referential_constraints WHERE constraint_schema=DATABASE()
      AND table_name IN ('miniapp_bindings','miniapp_consents'))
  THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Dedicated binding shape mismatch. Preserve prior receipts and review before retry';
  END IF;
END
-- +goose StatementEnd
CALL kg_check_miniapp_bindings();
DROP PROCEDURE kg_check_miniapp_bindings;

-- +goose Down
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Preserve dedicated binding receipts and privacy history';
