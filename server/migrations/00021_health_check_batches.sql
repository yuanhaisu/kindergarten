-- +goose Up
CREATE TABLE health_check_batches (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    created_at DATETIME(3) DEFAULT NULL,
    updated_at DATETIME(3) DEFAULT NULL,
    deleted_at DATETIME(3) DEFAULT NULL,
    kindergarten_id BIGINT UNSIGNED NOT NULL,
    operator_id BIGINT UNSIGNED NOT NULL,
    date DATE NOT NULL,
    class_id BIGINT UNSIGNED DEFAULT NULL,
    idempotency_key VARCHAR(64) NOT NULL,
    request_hash CHAR(64) NOT NULL,
    response_json JSON NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uk_health_batch_operator_key (kindergarten_id, operator_id, idempotency_key),
    KEY idx_health_batches_date (date),
    KEY idx_health_batches_deleted_at (deleted_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- +goose Down
DROP TABLE health_check_batches;
