-- +goose Up
CREATE TABLE pickup_verifications (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    created_at DATETIME(3) DEFAULT NULL,
    updated_at DATETIME(3) DEFAULT NULL,
    deleted_at DATETIME(3) DEFAULT NULL,
    kindergarten_id BIGINT UNSIGNED NOT NULL,
    class_id BIGINT UNSIGNED NOT NULL,
    student_id BIGINT UNSIGNED NOT NULL,
    qr_code_id BIGINT UNSIGNED NOT NULL,
    authorization_id BIGINT UNSIGNED NOT NULL,
    status TINYINT NOT NULL COMMENT '1待确认 2已确认 3已取消 4已过期',
    active_qr_code_id BIGINT UNSIGNED DEFAULT NULL,
    expires_at DATETIME(3) NOT NULL,
    verified_at DATETIME(3) NOT NULL,
    confirmed_at DATETIME(3) DEFAULT NULL,
    cancelled_at DATETIME(3) DEFAULT NULL,
    pickup_record_id BIGINT UNSIGNED DEFAULT NULL,
    created_by BIGINT UNSIGNED NOT NULL,
    confirmed_by BIGINT UNSIGNED DEFAULT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY idx_pickup_verifications_active_qr (active_qr_code_id),
    UNIQUE KEY idx_pickup_verifications_record (pickup_record_id),
    KEY idx_pickup_verifications_deleted_at (deleted_at),
    KEY idx_pickup_verifications_kindergarten_id (kindergarten_id),
    KEY idx_pickup_verifications_class_id (class_id),
    KEY idx_pickup_verifications_student_id (student_id),
    KEY idx_pickup_verifications_qr_code_id (qr_code_id),
    KEY idx_pickup_verifications_authorization_id (authorization_id),
    KEY idx_pickup_verifications_status_expires (status, expires_at),
    KEY idx_pickup_verifications_created_by (created_by),
    CONSTRAINT fk_pickup_verifications_student FOREIGN KEY (student_id) REFERENCES students (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_pickup_verifications_qr FOREIGN KEY (qr_code_id) REFERENCES pickup_qr_codes (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_pickup_verifications_authorization FOREIGN KEY (authorization_id) REFERENCES pickup_authorizations (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_pickup_verifications_record FOREIGN KEY (pickup_record_id) REFERENCES pickup_records (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- +goose Down
DROP TABLE pickup_verifications;
