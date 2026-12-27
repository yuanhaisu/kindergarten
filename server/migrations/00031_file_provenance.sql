-- +goose NO TRANSACTION
-- +goose Up
-- NULL provenance belongs to pre-migration rows. Current memberships are not
-- evidence of where an object was uploaded. Never backfill from user_roles.
DROP PROCEDURE IF EXISTS kg_add_file_provenance;
-- +goose StatementBegin
CREATE PROCEDURE kg_add_file_provenance()
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='files'
       AND column_name IN ('kindergarten_id','source_role','source_identity_id','source_contact_id','source_member_version'))
    AND NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE()
       AND table_name='files' AND index_name='idx_files_media_source')
  THEN
    ALTER TABLE files
      ADD COLUMN kindergarten_id BIGINT UNSIGNED NULL,
      ADD COLUMN source_role VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NULL,
      ADD COLUMN source_identity_id BIGINT UNSIGNED NULL,
      ADD COLUMN source_contact_id BIGINT UNSIGNED NULL,
      ADD COLUMN source_member_version BIGINT UNSIGNED NULL,
      ADD INDEX idx_files_media_source(file_url);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE()
       AND table_name='files' AND engine='InnoDB')
    OR COALESCE((SELECT GROUP_CONCAT(CONCAT(column_name,':',column_type) ORDER BY column_name)
       FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='files'
       AND column_name IN ('kindergarten_id','source_role','source_identity_id','source_contact_id','source_member_version')
       AND is_nullable='YES' AND extra='' AND column_default IS NULL
       AND (column_name<>'source_role' OR collation_name='ascii_bin')),'') <>
       'kindergarten_id:bigint unsigned,source_contact_id:bigint unsigned,source_identity_id:bigint unsigned,source_member_version:bigint unsigned,source_role:varchar(16)'
    OR (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE()
       AND table_name='files' AND index_name='idx_files_media_source')<>1
    OR NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE()
       AND table_name='files' AND index_name='idx_files_media_source' AND column_name='file_url'
       AND non_unique=1 AND sub_part IS NULL AND index_type='BTREE' AND is_visible='YES')
    OR EXISTS (SELECT 1 FROM information_schema.key_column_usage WHERE table_schema=DATABASE() AND table_name='files'
       AND column_name IN ('kindergarten_id','source_role','source_identity_id','source_contact_id','source_member_version')
       AND referenced_table_name IS NOT NULL)
  THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='File provenance shape mismatch. Preserve files and review before retry';
  END IF;
END
-- +goose StatementEnd
CALL kg_add_file_provenance();
DROP PROCEDURE kg_add_file_provenance;

-- +goose Down
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Preserve file provenance and private media isolation';
