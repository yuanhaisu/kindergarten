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
  created_at DATETIME(3) NOT NULL,
  PRIMARY KEY (client_id,release_version),
  CONSTRAINT fk_release_endpoint FOREIGN KEY (client_id)
    REFERENCES miniapp_endpoints(client_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

DROP PROCEDURE IF EXISTS kg_validate_pair_evidence;
-- +goose StatementBegin
CREATE PROCEDURE kg_validate_pair_evidence()
BEGIN
  IF COALESCE((SELECT GROUP_CONCAT(CONCAT(column_name, ':',column_type) ORDER BY ordinal_position)
      FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='miniapp_verifications'
      AND is_nullable='NO' AND (column_name<>'fingerprint' OR collation_name='ascii_bin')),'') <>
      'client_id:bigint unsigned,credential_version:bigint unsigned,fingerprint:char(64)'
    OR COALESCE((SELECT GROUP_CONCAT(CONCAT(column_name, ':',column_type) ORDER BY ordinal_position)
      FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='miniapp_releases'
      AND is_nullable='NO' AND (column_name NOT IN ('receipt_digest','release_version') OR collation_name='ascii_bin')),'') <>
      'client_id:bigint unsigned,release_version:varchar(64),receipt_digest:char(64),served:tinyint(1),created_at:datetime(3)'
    OR COALESCE((SELECT GROUP_CONCAT(CONCAT(table_name, '.', column_name) ORDER BY table_name,seq_in_index)
      FROM information_schema.statistics WHERE table_schema=DATABASE()
      AND table_name IN ('miniapp_verifications','miniapp_releases') AND index_name='PRIMARY' AND sub_part IS NULL),'') <>
      'miniapp_releases.client_id,miniapp_releases.release_version,miniapp_verifications.client_id'
    OR (SELECT COUNT(DISTINCT table_name) FROM information_schema.referential_constraints
      WHERE constraint_schema=DATABASE() AND table_name IN ('miniapp_verifications','miniapp_releases')
      AND referenced_table_name='miniapp_endpoints' AND delete_rule='CASCADE') <> 2
  THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Dedicated evidence shape mismatch. Preserve old data and review the schema before retrying';
  END IF;
END
-- +goose StatementEnd
CALL kg_validate_pair_evidence();
DROP PROCEDURE kg_validate_pair_evidence;

-- +goose Down
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Preserve dedicated application verification and deployment history';
