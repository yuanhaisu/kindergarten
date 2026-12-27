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

-- +goose Down
-- Existing deployments must keep registry, ownership and audit history.
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Dedicated application identities require a compatible service and forward migration';
