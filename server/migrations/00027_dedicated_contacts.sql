-- +goose NO TRANSACTION
-- +goose Up
-- Shared login numbers are never copied into dedicated member records.
DROP PROCEDURE IF EXISTS kg_check_dedicated_contacts;
-- +goose StatementBegin
CREATE PROCEDURE kg_check_dedicated_contacts()
BEGIN
  IF (SELECT COUNT(*) FROM information_schema.statistics
      WHERE table_schema=DATABASE() AND table_name='users' AND index_name='uk_users_phone_active'
        AND column_name='phone_active' AND non_unique=0) <> 1 THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Restore the global login phone constraint before adding dedicated contacts';
  END IF;
  IF EXISTS (
    SELECT 1 FROM user_roles ur JOIN kindergartens k ON k.id=ur.kindergarten_id
    WHERE k.app_channel='dedicated' AND ur.deleted_at IS NULL AND ur.role IN ('teacher','parent')
    GROUP BY ur.kindergarten_id,ur.user_id,ur.role HAVING COUNT(*)>1
  ) THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Review duplicate dedicated memberships before retrying. No contact was imported';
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
