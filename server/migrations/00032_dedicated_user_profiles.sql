-- +goose NO TRANSACTION
-- +goose Up
-- A dedicated display profile belongs to one assignment, never the global
-- account. There is no copy of existing nicknames, gender or avatars.
CREATE TABLE IF NOT EXISTS dedicated_user_profiles (
  kindergarten_id BIGINT UNSIGNED NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  source_role VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  identity_id BIGINT UNSIGNED NOT NULL,
  contact_id BIGINT UNSIGNED NOT NULL,
  member_version BIGINT UNSIGNED NOT NULL,
  nickname VARCHAR(64) NOT NULL,
  gender INT NOT NULL,
  avatar VARCHAR(512) NOT NULL,
  PRIMARY KEY (kindergarten_id,user_id,source_role,identity_id,contact_id,member_version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

DROP PROCEDURE IF EXISTS kg_check_dedicated_profiles;
-- +goose StatementBegin
CREATE PROCEDURE kg_check_dedicated_profiles()
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE()
      AND table_name='dedicated_user_profiles' AND table_type='BASE TABLE'
      AND engine='InnoDB' AND table_collation='utf8mb4_0900_ai_ci')
    OR (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE()
      AND table_name='dedicated_user_profiles')<>9
    OR COALESCE((SELECT GROUP_CONCAT(CONCAT(column_name,':',column_type) ORDER BY ordinal_position)
      FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='dedicated_user_profiles'
      AND is_nullable='NO' AND extra='' AND column_default IS NULL AND generation_expression=''
      AND (column_name<>'source_role' OR collation_name='ascii_bin')
      AND (column_name NOT IN ('nickname','avatar') OR collation_name='utf8mb4_0900_ai_ci')),'') <>
      'kindergarten_id:bigint unsigned,user_id:bigint unsigned,source_role:varchar(16),identity_id:bigint unsigned,contact_id:bigint unsigned,member_version:bigint unsigned,nickname:varchar(64),gender:int,avatar:varchar(512)'
    OR EXISTS (SELECT 1 FROM information_schema.triggers WHERE event_object_schema=DATABASE()
      AND event_object_table='dedicated_user_profiles')
    OR (SELECT COUNT(*) FROM information_schema.table_constraints WHERE table_schema=DATABASE()
      AND table_name='dedicated_user_profiles')<>1
    -- Every part of the sole unique key must be present in the exact match.
    -- Filtering out a trailing prefix column alone would allow a second
    -- profile for the same assignment during an upsert.
    OR (SELECT COUNT(*) FROM information_schema.statistics WHERE table_schema=DATABASE()
      AND table_name='dedicated_user_profiles' AND (non_unique=0 OR expression IS NOT NULL))<>6
    OR COALESCE((SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index)
      FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='dedicated_user_profiles'
      AND index_name='PRIMARY' AND sub_part IS NULL AND non_unique=0 AND index_type='BTREE'
      AND is_visible='YES' AND collation='A' AND expression IS NULL),'') <>
      'kindergarten_id,user_id,source_role,identity_id,contact_id,member_version'
  THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Dedicated profile shape mismatch. Preserve profiles and review before retry';
  END IF;
END
-- +goose StatementEnd
CALL kg_check_dedicated_profiles();
DROP PROCEDURE kg_check_dedicated_profiles;

-- +goose Down
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Preserve dedicated profiles and assignment isolation';
