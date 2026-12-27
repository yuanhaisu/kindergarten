-- +goose NO TRANSACTION
-- +goose Up
-- Shared login numbers are never copied into dedicated member records.
DROP PROCEDURE IF EXISTS kg_check_dedicated_contacts;
-- +goose StatementBegin
CREATE PROCEDURE kg_check_dedicated_contacts()
BEGIN
  IF NOT ((SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index) FROM information_schema.statistics
      WHERE table_schema=DATABASE() AND table_name='users' AND index_name='uk_users_phone_active'
        AND non_unique=0 HAVING COUNT(*)=1 AND COUNT(sub_part)=0)<=>'phone_active') THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Restore the global login phone constraint before adding dedicated contacts';
  END IF;
  IF EXISTS (
    SELECT 1 FROM user_roles ur JOIN kindergartens k ON k.id=ur.kindergarten_id
    WHERE k.app_channel='dedicated' AND ur.deleted_at IS NULL AND ur.role IN ('teacher','parent')
    GROUP BY ur.kindergarten_id,ur.user_id,ur.role HAVING COUNT(*)>1
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Review duplicate dedicated memberships before retrying. No contact was imported';
  END IF;
  -- MySQL DDL is not rolled back together. A retry can encounter a
  -- previously created first table. Resume only if its invariants match.
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='dedicated_contacts')
  AND (
    (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='dedicated_contacts' AND engine='InnoDB')<>1
    OR (SELECT COUNT(*) FROM information_schema.columns
          WHERE table_schema=DATABASE() AND table_name='dedicated_contacts' AND (
            (is_nullable='NO' AND data_type='bigint' AND column_type LIKE '%unsigned%' AND (
              (column_name='id' AND extra='auto_increment') OR column_name IN ('kindergarten_id','user_id')
              OR (column_name='auth_version' AND column_default='1')))
            OR (column_name='role' AND column_type='varchar(16)' AND collation_name='ascii_bin' AND is_nullable='NO')
            OR (column_name='phone' AND column_type='varchar(11)' AND collation_name='ascii_bin' AND is_nullable='NO')
            OR (column_name IN ('active','confirmed') AND data_type='tinyint' AND is_nullable='NO' AND column_default='0')
            OR (column_name='active_phone' AND column_type='varchar(11)' AND collation_name='ascii_bin' AND extra='STORED GENERATED'
                AND REPLACE(REPLACE(LOWER(generation_expression),'`',''),' ','')='if(active,phone,null)')
          ))<>9
    OR (SELECT COUNT(*) FROM (
          SELECT index_name, GROUP_CONCAT(column_name ORDER BY seq_in_index) AS cols
          FROM information_schema.statistics
          WHERE table_schema=DATABASE() AND table_name='dedicated_contacts' AND non_unique=0
          GROUP BY index_name
          HAVING COUNT(*)=COUNT(column_name) AND COUNT(sub_part)=0
        ) AS keys_found WHERE (index_name='PRIMARY' AND cols='id')
          OR (index_name='uk_dedicated_member' AND cols='kindergarten_id,role,user_id')
          OR (index_name='uk_dedicated_phone' AND cols='kindergarten_id,role,active_phone'))<>3
    -- A matching constraint name alone does not establish that it still
    -- enforces the same expression. Normalize MySQL 8 display formatting.
    OR (SELECT COUNT(*) FROM (
          SELECT t.constraint_name, BINARY REPLACE(REPLACE(REPLACE(
            REGEXP_REPLACE(c.check_clause,'_(utf8mb4|utf8mb3|latin1|ascii)',''),
            '`',''),' ',''),CONCAT(CHAR(92),CHAR(39)),CHAR(39)) AS expr
          FROM information_schema.table_constraints t JOIN information_schema.check_constraints c
            ON c.constraint_schema=t.constraint_schema AND c.constraint_name=t.constraint_name
          WHERE t.table_schema=DATABASE() AND t.table_name='dedicated_contacts'
            AND t.constraint_type='CHECK' AND t.enforced='YES'
        ) AS checks_found
        WHERE (constraint_name='chk_dc_role' AND expr='(rolein(''teacher'',''parent''))')
          OR (constraint_name='chk_dc_phone' AND expr='((char_length(phone)=11)andregexp_like(phone,''^1[3-9][0-9]{9}$''))')
          OR (constraint_name='chk_dc_version' AND expr='(auth_version>0)')
          OR (constraint_name='chk_dc_flags' AND expr='((activein(0,1))and(confirmedin(0,1))and(confirmed<=active))'))<>4
    OR (SELECT COUNT(*) FROM information_schema.referential_constraints
          WHERE constraint_schema=DATABASE() AND table_name='dedicated_contacts'
            AND delete_rule='RESTRICT' AND update_rule IN ('RESTRICT','NO ACTION'))<>2
    OR (SELECT COUNT(*) FROM information_schema.key_column_usage
          WHERE table_schema=DATABASE() AND table_name='dedicated_contacts' AND referenced_table_schema=DATABASE()
            AND referenced_column_name='id' AND ((column_name='kindergarten_id' AND referenced_table_name='kindergartens')
              OR (column_name='user_id' AND referenced_table_name='users')))<>2
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Incompatible dedicated contact structure. Preserve and review the existing table before retrying';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='dedicated_contact_history')
  AND (
    (SELECT COUNT(*) FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name='dedicated_contact_history' AND engine='InnoDB')<>1
    OR (SELECT COUNT(*) FROM information_schema.columns
          WHERE table_schema=DATABASE() AND table_name='dedicated_contact_history' AND is_nullable='NO' AND (
              (column_name='kindergarten_id' AND data_type='bigint' AND column_type LIKE '%unsigned%')
              OR (column_name='role' AND column_type='varchar(16)' AND collation_name='ascii_bin')
              OR (column_name='phone' AND column_type='varchar(11)' AND collation_name='ascii_bin')))<>3
    OR NOT ((SELECT GROUP_CONCAT(column_name ORDER BY seq_in_index) FROM information_schema.statistics
          WHERE table_schema=DATABASE() AND table_name='dedicated_contact_history' AND index_name='PRIMARY'
            AND non_unique=0 HAVING COUNT(*)=3 AND COUNT(sub_part)=0)<=>'kindergarten_id,role,phone')
    OR (SELECT COUNT(*) FROM information_schema.referential_constraints
          WHERE constraint_schema=DATABASE() AND table_name='dedicated_contact_history'
            AND delete_rule='RESTRICT' AND update_rule IN ('RESTRICT','NO ACTION'))<>1
    OR (SELECT COUNT(*) FROM information_schema.key_column_usage
          WHERE table_schema=DATABASE() AND table_name='dedicated_contact_history' AND referenced_table_schema=DATABASE()
            AND column_name='kindergarten_id' AND referenced_table_name='kindergartens' AND referenced_column_name='id')<>1
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Incompatible dedicated contact history. Preserve and review the existing table before retrying';
  END IF;
END
-- +goose StatementEnd
CALL kg_check_dedicated_contacts();
DROP PROCEDURE kg_check_dedicated_contacts;

-- Keep the row through deactivation and re-employment to prevent version reuse.
CREATE TABLE IF NOT EXISTS dedicated_contacts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  kindergarten_id BIGINT UNSIGNED NOT NULL,
  role VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  user_id BIGINT UNSIGNED NOT NULL,
  phone VARCHAR(11) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  auth_version BIGINT UNSIGNED NOT NULL DEFAULT 1,
  active BOOLEAN NOT NULL DEFAULT FALSE,
  confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  active_phone VARCHAR(11) CHARACTER SET ascii COLLATE ascii_bin
    GENERATED ALWAYS AS (IF(active,phone,NULL)) STORED,
  PRIMARY KEY (id),
  UNIQUE KEY uk_dedicated_member (kindergarten_id,role,user_id),
  UNIQUE KEY uk_dedicated_phone (kindergarten_id,role,active_phone),
  CONSTRAINT chk_dc_role CHECK (role IN ('teacher','parent')),
  CONSTRAINT chk_dc_phone CHECK (CHAR_LENGTH(phone)=11 AND phone REGEXP '^1[3-9][0-9]{9}$'),
  CONSTRAINT chk_dc_version CHECK (auth_version > 0),
  CONSTRAINT chk_dc_flags CHECK (active IN (0,1) AND confirmed IN (0,1) AND confirmed <= active),
  CONSTRAINT fk_dc_kindergarten FOREIGN KEY (kindergarten_id) REFERENCES kindergartens(id) ON DELETE RESTRICT,
  CONSTRAINT fk_dc_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Remember a number was used without storing its previous owner or any consent.
CREATE TABLE IF NOT EXISTS dedicated_contact_history (
  kindergarten_id BIGINT UNSIGNED NOT NULL,
  role VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  phone VARCHAR(11) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (kindergarten_id,role,phone),
  CONSTRAINT fk_dch_kindergarten FOREIGN KEY (kindergarten_id) REFERENCES kindergartens(id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- +goose Down
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Contact history and authorization versions require a compatible service and forward migration';
