-- +goose Up
ALTER TABLE task_check_ins
    ADD COLUMN version BIGINT UNSIGNED NOT NULL DEFAULT 1 AFTER response_id,
    ADD COLUMN withdrawn_at DATETIME(3) NULL AFTER version;

CREATE TABLE task_checkin_revisions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    created_at DATETIME(3) DEFAULT NULL,
    updated_at DATETIME(3) DEFAULT NULL,
    deleted_at DATETIME(3) DEFAULT NULL,
    kindergarten_id BIGINT UNSIGNED NOT NULL,
    task_id BIGINT UNSIGNED NOT NULL,
    check_in_id BIGINT UNSIGNED NOT NULL,
    student_id BIGINT UNSIGNED NOT NULL,
    version BIGINT UNSIGNED NOT NULL,
    content VARCHAR(500) NOT NULL,
    media_file_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
    media_url VARCHAR(500) NOT NULL DEFAULT '',
    response_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
    response_snapshot JSON NULL,
    supplements_snapshot JSON NULL,
    event_type VARCHAR(20) NOT NULL,
    actor_user_id BIGINT UNSIGNED NOT NULL,
    event_at DATETIME(3) NOT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY idx_task_checkin_revision_version (check_in_id, version),
    KEY idx_task_checkin_revisions_deleted_at (deleted_at),
    KEY idx_task_checkin_revisions_kindergarten_id (kindergarten_id),
    KEY idx_task_checkin_revisions_task_id (task_id),
    KEY idx_task_checkin_revisions_check_in_id (check_in_id),
    KEY idx_task_checkin_revisions_student_id (student_id),
    CONSTRAINT fk_task_checkin_revisions_checkin FOREIGN KEY (check_in_id)
        REFERENCES task_check_ins (id) ON DELETE RESTRICT ON UPDATE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- DATETIME 列按园所业务墙钟 Asia/Shanghai 读写；快照时间显式输出 RFC3339 +08:00。
INSERT INTO task_checkin_revisions (
    created_at, updated_at, kindergarten_id, task_id, check_in_id, student_id,
    version, content, media_file_id, media_url, response_id, response_snapshot,
    supplements_snapshot, event_type, actor_user_id, event_at
)
SELECT
    c.created_at,
    c.created_at,
    t.kindergarten_id,
    c.task_id,
    c.id,
    c.student_id,
    1,
    COALESCE(c.content, ''),
    c.media_file_id,
    COALESCE(c.media_url, ''),
    c.response_id,
    CASE WHEN c.response_id = 0 THEN NULL ELSE (
        SELECT JSON_OBJECT(
            'id', r.id,
            'teacher_id', r.teacher_id,
            'ritual', r.ritual,
            'sticker_key', COALESCE(r.sticker_key, ''),
            'content', COALESCE(r.content, ''),
            'media_file_id', r.media_file_id,
            'media_url', COALESCE(r.media_url, ''),
            'response_type', r.response_type,
            'period_start', DATE_FORMAT(r.period_start, '%Y-%m-%dT%H:%i:%s.%f+08:00'),
            'period_end', DATE_FORMAT(r.period_end, '%Y-%m-%dT%H:%i:%s.%f+08:00'),
            'created_at', DATE_FORMAT(r.created_at, '%Y-%m-%dT%H:%i:%s.%f+08:00')
        )
        FROM task_responses r
        WHERE r.id = c.response_id AND r.deleted_at IS NULL
    ) END,
    CASE WHEN c.response_id = 0 THEN JSON_ARRAY() ELSE COALESCE((
        SELECT JSON_ARRAYAGG(JSON_OBJECT(
            'id', sr.id,
            'teacher_id', sr.teacher_id,
            'ritual', sr.ritual,
            'sticker_key', COALESCE(sr.sticker_key, ''),
            'content', COALESCE(sr.content, ''),
            'media_file_id', sr.media_file_id,
            'media_url', COALESCE(sr.media_url, ''),
            'response_type', sr.response_type,
            'period_start', DATE_FORMAT(sr.period_start, '%Y-%m-%dT%H:%i:%s.%f+08:00'),
            'period_end', DATE_FORMAT(sr.period_end, '%Y-%m-%dT%H:%i:%s.%f+08:00'),
            'created_at', DATE_FORMAT(sr.created_at, '%Y-%m-%dT%H:%i:%s.%f+08:00')
        ))
        FROM task_response_supplements s
        INNER JOIN task_responses sr ON sr.id = s.response_id AND sr.deleted_at IS NULL
        INNER JOIN task_responses main_response ON main_response.id = c.response_id
        WHERE s.check_in_id = c.id AND s.deleted_at IS NULL
          AND sr.id > main_response.id
    ), JSON_ARRAY()) END,
    'submitted',
    c.user_id,
    c.created_at
FROM task_check_ins c
INNER JOIN parent_tasks t ON t.id = c.task_id
WHERE c.deleted_at IS NULL
  AND NOT EXISTS (
      SELECT 1 FROM task_checkin_revisions existing
      WHERE existing.check_in_id = c.id AND existing.version = 1
  );

-- +goose StatementBegin
CREATE TRIGGER trg_task_checkin_revisions_no_update
BEFORE UPDATE ON task_checkin_revisions
FOR EACH ROW
BEGIN
    -- 账号合并会把同一自然人的 pending actor 纠正为正式账号；只允许这一列变化。
    -- 版本、内容、回应快照、事件与时间等审计内容仍不可覆盖。
    IF NOT (
        NEW.actor_user_id <> OLD.actor_user_id
        AND NEW.id = OLD.id
        AND NEW.created_at <=> OLD.created_at
        AND NEW.updated_at <=> OLD.updated_at
        AND NEW.deleted_at <=> OLD.deleted_at
        AND NEW.kindergarten_id = OLD.kindergarten_id
        AND NEW.task_id = OLD.task_id
        AND NEW.check_in_id = OLD.check_in_id
        AND NEW.student_id = OLD.student_id
        AND NEW.version = OLD.version
        AND NEW.content = OLD.content
        AND NEW.media_file_id = OLD.media_file_id
        AND NEW.media_url = OLD.media_url
        AND NEW.response_id = OLD.response_id
        AND NEW.response_snapshot <=> OLD.response_snapshot
        AND NEW.supplements_snapshot <=> OLD.supplements_snapshot
        AND NEW.event_type = OLD.event_type
        AND NEW.event_at = OLD.event_at
    ) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'task_checkin_revisions is append-only';
    END IF;
END;
-- +goose StatementEnd

-- +goose StatementBegin
CREATE TRIGGER trg_task_checkin_revisions_no_delete
BEFORE DELETE ON task_checkin_revisions
FOR EACH ROW
BEGIN
    -- 任务软删后的显式清理仍允许执行；普通 DELETE/REPLACE 必须失败。
    IF NOT EXISTS (
        SELECT 1 FROM parent_tasks
        WHERE id = OLD.task_id AND deleted_at IS NOT NULL
    ) THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'task_checkin_revisions is append-only';
    END IF;
END;
-- +goose StatementEnd

-- +goose Down
DROP TRIGGER IF EXISTS trg_task_checkin_revisions_no_update;
DROP TRIGGER IF EXISTS trg_task_checkin_revisions_no_delete;
DROP TABLE task_checkin_revisions;
ALTER TABLE task_check_ins
    DROP COLUMN withdrawn_at,
    DROP COLUMN version;
