-- +goose Up
CREATE TABLE class_share_decisions (
 id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
 kindergarten_id BIGINT UNSIGNED NOT NULL,
 student_id BIGINT UNSIGNED NOT NULL,
 binding_id BIGINT UNSIGNED NOT NULL,
 user_id BIGINT UNSIGNED NOT NULL,
 allowed BOOLEAN NOT NULL,
 policy VARCHAR(32) NOT NULL,
 created_at DATETIME(3) NOT NULL,
 INDEX idx_share_binding (kindergarten_id,student_id,binding_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE album_photos ADD COLUMN subjects_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
 ADD COLUMN first_published_at DATETIME(3) NULL;
-- Historical albums must never gain a new first publication time by being republished.
UPDATE album_photos SET first_published_at='1970-01-01 00:00:00.000';

-- +goose Down
-- Preserve guardian decisions for audit. Rollback to pre-consent readers is unsafe.
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Class share audit and visibility require forward migration';
