-- +goose NO TRANSACTION
-- +goose Up
-- Do not infer verification or release from the presence of a client.
CREATE TABLE IF NOT EXISTS miniapp_verifications (
  client_id BIGINT UNSIGNED NOT NULL,
  credential_version BIGINT UNSIGNED NOT NULL,
  fingerprint CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (client_id),
  CONSTRAINT fk_verification_endpoint FOREIGN KEY (client_id)
    REFERENCES miniapp_endpoints(client_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

CREATE TABLE IF NOT EXISTS miniapp_releases (
  client_id BIGINT UNSIGNED NOT NULL,
  release_version VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  receipt_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  served BOOLEAN NOT NULL DEFAULT FALSE,
  pending_upgrade_digest CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL DEFAULT '',
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (client_id,release_version),
  CONSTRAINT fk_release_endpoint FOREIGN KEY (client_id)
    REFERENCES miniapp_endpoints(client_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

DROP PROCEDURE IF EXISTS kg_validate_pair_evidence;
-- +goose StatementBegin
CREATE PROCEDURE kg_validate_pair_evidence()
BEGIN
  -- A pre-existing table cannot change whether an unpublished build counts
  -- as served, rewrite the rollout marker, or attach evidence to another app.
  IF (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE()
      AND table_name IN ('miniapp_verifications','miniapp_releases')
      AND table_type='BASE TABLE' AND engine='InnoDB' AND table_collation='utf8mb4_0900_ai_ci') <> 2
    OR (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE()
      AND table_name IN ('miniapp_verifications','miniapp_releases')) <> 9
    OR (SELECT COUNT(*) FROM information_schema.columns c JOIN (
        SELECT 'miniapp_verifications' tbl, 1 pos, 'client_id' col, 'bigint unsigned' typ, NULL def
        UNION ALL SELECT 'miniapp_verifications', 2, 'credential_version', 'bigint unsigned', NULL
        UNION ALL SELECT 'miniapp_verifications', 3, 'fingerprint', 'char(64)', NULL
        UNION ALL SELECT 'miniapp_releases', 1, 'client_id', 'bigint unsigned', NULL
        UNION ALL SELECT 'miniapp_releases', 2, 'release_version', 'varchar(64)', NULL
        UNION ALL SELECT 'miniapp_releases', 3, 'receipt_digest', 'char(64)', NULL
        UNION ALL SELECT 'miniapp_releases', 4, 'served', 'tinyint(1)', '0'
        UNION ALL SELECT 'miniapp_releases', 5, 'pending_upgrade_digest', 'char(64)', ''
        UNION ALL SELECT 'miniapp_releases', 6, 'created_at', 'datetime(3)', NULL
      ) expected ON CAST(c.table_name AS BINARY)=expected.tbl AND c.ordinal_position=expected.pos
        AND CAST(c.column_name AS BINARY)=expected.col AND CAST(c.column_type AS BINARY)=expected.typ
        AND (CAST(c.column_default AS BINARY) <=> CAST(expected.def AS BINARY))
      WHERE c.table_schema=DATABASE() AND c.is_nullable='NO' AND c.extra='' AND c.generation_expression=''
        AND IF(c.data_type IN ('char','varchar'), c.character_set_name='ascii' AND c.collation_name='ascii_bin',
          c.character_set_name IS NULL AND c.collation_name IS NULL)) <> 9
    OR EXISTS (SELECT 1 FROM information_schema.triggers WHERE event_object_schema=DATABASE()
      AND event_object_table IN ('miniapp_verifications','miniapp_releases'))
    OR (SELECT COUNT(*) FROM information_schema.table_constraints WHERE table_schema=DATABASE()
      AND table_name IN ('miniapp_verifications','miniapp_releases')) <> 4
    OR (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE()
      AND table_name IN ('miniapp_verifications','miniapp_releases') AND (non_unique=0 OR expression IS NOT NULL)) <> 3
    OR (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE()
      AND table_name IN ('miniapp_verifications','miniapp_releases') AND index_name='PRIMARY'
      AND sub_part IS NULL AND index_type='BTREE' AND is_visible='YES' AND collation='A'
      AND ((seq_in_index=1 AND column_name='client_id')
        OR (table_name='miniapp_releases' AND seq_in_index=2 AND column_name='release_version'))) <> 3
    OR (SELECT COUNT(*) FROM information_schema.key_column_usage WHERE table_schema=DATABASE()
      AND table_name IN ('miniapp_verifications','miniapp_releases') AND referenced_table_name IS NOT NULL) <> 2
    OR (SELECT COUNT(*) FROM information_schema.referential_constraints r
      JOIN information_schema.key_column_usage k ON k.constraint_schema=r.constraint_schema
        AND k.table_schema=r.constraint_schema AND k.table_name=r.table_name AND k.constraint_name=r.constraint_name
      WHERE r.constraint_schema=DATABASE() AND k.referenced_table_schema=DATABASE()
        AND k.column_name='client_id' AND k.referenced_table_name='miniapp_endpoints' AND k.referenced_column_name='client_id'
        AND r.delete_rule='CASCADE' AND r.update_rule IN ('RESTRICT','NO ACTION')
        AND ((r.table_name='miniapp_verifications' AND r.constraint_name='fk_verification_endpoint')
          OR (r.table_name='miniapp_releases' AND r.constraint_name='fk_release_endpoint'))) <> 2
  THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Dedicated evidence shape mismatch. Preserve old data and review the schema before retrying';
  END IF;
END
-- +goose StatementEnd
CALL kg_validate_pair_evidence();
DROP PROCEDURE kg_validate_pair_evidence;

-- +goose Down
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Preserve dedicated application verification and deployment history';
