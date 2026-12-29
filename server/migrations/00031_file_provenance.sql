-- +goose NO TRANSACTION
-- +goose Up
-- NULL provenance belongs to pre-migration rows. Current memberships are not
-- evidence of where an object was uploaded. Never backfill from user_roles.
DROP PROCEDURE IF EXISTS kg_add_file_provenance;
-- +goose StatementBegin
CREATE PROCEDURE kg_add_file_provenance()
BEGIN
  -- Check the old authorization inputs before the implicitly committed ALTER.
  -- Keep unrelated legacy fields and ordinary auxiliary indexes intact.
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE()
       AND table_name='files' AND table_type='BASE TABLE' AND engine='InnoDB'
       AND table_collation='utf8mb4_0900_ai_ci')
    OR (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE()
       AND table_name='files' AND column_default IS NULL AND generation_expression=''
       AND extra=IF(column_name='id','auto_increment','')
       AND ((column_name IN ('id','user_id') AND column_type='bigint unsigned' AND is_nullable='NO')
         OR (column_name='deleted_at' AND column_type='datetime(3)' AND is_nullable='YES')
         OR (collation_name='utf8mb4_0900_ai_ci' AND (
              (column_name IN ('file_url','thumb_url') AND column_type='varchar(512)' AND is_nullable='YES')
           OR (column_name='file_type' AND column_type='varchar(32)' AND is_nullable='YES')
           OR (column_name='biz_type' AND column_type='varchar(32)' AND is_nullable='NO')))))<>7
    OR EXISTS (SELECT 1 FROM information_schema.triggers WHERE event_object_schema=DATABASE()
       AND event_object_table='files')
    -- Only the primary key and the original restrictive owner FK may constrain writes.
    OR (SELECT COUNT(*) FROM information_schema.table_constraints WHERE table_schema=DATABASE()
       AND table_name='files')<>2
    OR (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE()
       AND table_name='files' AND (non_unique=0 OR expression IS NOT NULL))<>1
    OR NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE()
       AND table_name='files' AND index_name='PRIMARY' AND column_name='id'
       AND non_unique=0 AND sub_part IS NULL AND index_type='BTREE' AND collation='A' AND is_visible='YES')
    OR (SELECT COUNT(*) FROM information_schema.key_column_usage WHERE table_schema=DATABASE()
       AND table_name='files' AND referenced_table_name IS NOT NULL)<>1
    OR NOT EXISTS (SELECT 1 FROM information_schema.key_column_usage k
       JOIN information_schema.referential_constraints r ON r.constraint_schema=k.constraint_schema
         AND r.table_name=k.table_name AND r.constraint_name=k.constraint_name
       WHERE k.table_schema=DATABASE() AND k.table_name='files' AND k.column_name='user_id'
         AND k.referenced_table_schema=DATABASE() AND k.referenced_table_name='users'
         AND k.referenced_column_name='id' AND r.update_rule='RESTRICT' AND r.delete_rule='RESTRICT')
  THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='File provenance shape mismatch. Preserve files and review before retry';
  END IF;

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

  IF COALESCE((SELECT GROUP_CONCAT(CONCAT(column_name,':',column_type) ORDER BY column_name)
       FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='files'
       AND column_name IN ('kindergarten_id','source_role','source_identity_id','source_contact_id','source_member_version')
       AND is_nullable='YES' AND extra='' AND column_default IS NULL AND generation_expression=''
       AND (column_name<>'source_role' OR collation_name='ascii_bin')),'') <>
       'kindergarten_id:bigint unsigned,source_contact_id:bigint unsigned,source_identity_id:bigint unsigned,source_member_version:bigint unsigned,source_role:varchar(16)'
    OR (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE()
       AND table_name='files' AND index_name='idx_files_media_source')<>1
    OR NOT EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE()
       AND table_name='files' AND index_name='idx_files_media_source' AND column_name='file_url'
       AND non_unique=1 AND sub_part IS NULL AND index_type='BTREE' AND is_visible='YES'
       AND collation='A' AND expression IS NULL)
  THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='File provenance shape mismatch. Preserve files and review before retry';
  END IF;
END
-- +goose StatementEnd
CALL kg_add_file_provenance();
DROP PROCEDURE kg_add_file_provenance;

-- +goose Down
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Preserve file provenance and private media isolation';
