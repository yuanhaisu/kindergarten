-- +goose Up
CREATE TABLE attendance_resolutions (
 id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
 kindergarten_id BIGINT UNSIGNED NOT NULL,
 student_id BIGINT UNSIGNED NOT NULL,
 attendance_id BIGINT UNSIGNED NOT NULL,
 leave_id BIGINT UNSIGNED NOT NULL,
 day DATE NOT NULL,
 decision VARCHAR(12) NOT NULL,
 reason VARCHAR(300) NOT NULL,
 reviewer_id BIGINT UNSIGNED NOT NULL,
 created_at DATETIME(3) NOT NULL,
 UNIQUE KEY uk_resolution_day (kindergarten_id, student_id, day),
 CHECK (decision IN ('present','leave')),
 CHECK (CHAR_LENGTH(TRIM(reason)) > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
INSERT INTO admin_permissions (created_at, updated_at, code, name, module)
VALUES (NOW(3),NOW(3),'attendance:resolve','园长处理出勤冲突','attendance');

-- +goose Down
DELETE rp FROM admin_role_permissions rp JOIN admin_permissions p ON rp.permission_id=p.id WHERE p.code='attendance:resolve';
DELETE FROM admin_permissions WHERE code='attendance:resolve';
DROP TABLE attendance_resolutions;
