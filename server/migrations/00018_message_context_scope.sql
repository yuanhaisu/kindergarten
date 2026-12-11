-- +goose Up
ALTER TABLE messages
    ADD COLUMN context VARCHAR(16) NOT NULL DEFAULT 'unknown' AFTER type,
    ADD COLUMN kindergarten_id BIGINT UNSIGNED NOT NULL DEFAULT 0 AFTER context,
    ADD COLUMN student_id BIGINT UNSIGNED NOT NULL DEFAULT 0 AFTER kindergarten_id,
    ADD COLUMN context_source VARCHAR(32) NOT NULL DEFAULT 'unknown' AFTER student_id,
    ADD KEY idx_messages_scope (user_id, context, kindergarten_id, student_id, is_read);

-- 接送：reference_id 权威指向接送记录。
UPDATE messages m
INNER JOIN pickup_records p ON p.id = m.reference_id AND p.deleted_at IS NULL
SET m.context = 'child',
    m.kindergarten_id = p.kindergarten_id,
    m.student_id = p.student_id,
    m.context_source = 'pickup'
WHERE m.deleted_at IS NULL
  AND m.type = 'pickup'
  AND m.title = '孩子已被接走'
  AND m.context = 'unknown'
  AND m.kindergarten_id = 0
  AND m.student_id = 0
  AND m.context_source = 'unknown';

-- 滞留提醒的 reference_id 是 student_id（不是接送记录），按固定标题与孩子记录回填。
UPDATE messages m
INNER JOIN students st ON st.id = m.reference_id AND st.deleted_at IS NULL
SET m.context = 'child',
    m.kindergarten_id = st.kindergarten_id,
    m.student_id = st.id,
    m.context_source = 'pickup'
WHERE m.deleted_at IS NULL
  AND m.type = 'pickup'
  AND m.title = '孩子尚未被接走'
  AND m.context = 'unknown'
  AND m.kindergarten_id = 0
  AND m.student_id = 0
  AND m.context_source = 'unknown';

-- 晨检：system 类型不代表全局，reference_id 权威指向某个孩子的晨检记录。
UPDATE messages m
INNER JOIN morning_health_checks h ON h.id = m.reference_id AND h.deleted_at IS NULL
SET m.context = 'child',
    m.kindergarten_id = h.kindergarten_id,
    m.student_id = h.student_id,
    m.context_source = 'health_check'
WHERE m.deleted_at IS NULL
  AND m.type = 'system'
  AND (m.title LIKE '晨检提醒：%' OR m.title LIKE '【紧急】晨检提醒：%')
  AND m.context = 'unknown'
  AND m.kindergarten_id = 0
  AND m.student_id = 0
  AND m.context_source = 'unknown';

-- 任务发布：个体任务用 target_student_id；班级任务用服务端写出的深链孩子。
UPDATE messages m
INNER JOIN parent_tasks t ON t.id = m.reference_id AND t.deleted_at IS NULL
INNER JOIN students st ON st.id = CASE
    WHEN t.target_student_id > 0 THEN t.target_student_id
    ELSE CAST(SUBSTRING_INDEX(SUBSTRING_INDEX(m.action_path, 'student_id=', -1), '&', 1) AS UNSIGNED)
END
INNER JOIN student_parents sp ON sp.student_id = st.id AND sp.user_id = m.user_id AND sp.deleted_at IS NULL
SET m.context = 'child',
    m.kindergarten_id = t.kindergarten_id,
    m.student_id = st.id,
    m.context_source = 'task'
WHERE m.deleted_at IS NULL
  AND m.type = 'task'
  AND m.title LIKE '新亲子任务：%'
  AND st.deleted_at IS NULL
  AND st.kindergarten_id = t.kindergarten_id
  AND (
    (t.target_student_id > 0 AND CAST(SUBSTRING_INDEX(SUBSTRING_INDEX(m.action_path, 'student_id=', -1), '&', 1) AS UNSIGNED) = t.target_student_id)
    OR (t.target_student_id = 0 AND st.class_id = t.class_id)
  )
  AND m.context = 'unknown'
  AND m.kindergarten_id = 0
  AND m.student_id = 0
  AND m.context_source = 'unknown';

-- 任务主回应：reference_id 是 response_id，深链孩子必须确实被该回应覆盖。
UPDATE messages m
INNER JOIN task_responses r ON r.id = m.reference_id AND r.deleted_at IS NULL
INNER JOIN task_check_ins c ON c.response_id = r.id AND c.task_id = r.task_id AND c.deleted_at IS NULL
INNER JOIN parent_tasks t ON t.id = r.task_id AND t.deleted_at IS NULL
INNER JOIN students st ON st.id = c.student_id AND st.deleted_at IS NULL
INNER JOIN student_parents sp ON sp.student_id = st.id AND sp.user_id = m.user_id AND sp.deleted_at IS NULL
SET m.context = 'child',
    m.kindergarten_id = t.kindergarten_id,
    m.student_id = st.id,
    m.context_source = 'task'
WHERE m.deleted_at IS NULL
  AND m.type = 'task'
  AND m.title LIKE '老师回应了：%'
  AND st.kindergarten_id = t.kindergarten_id
  AND CAST(SUBSTRING_INDEX(SUBSTRING_INDEX(m.action_path, 'student_id=', -1), '&', 1) AS UNSIGNED) = st.id
  AND m.context = 'unknown'
  AND m.kindergarten_id = 0
  AND m.student_id = 0
  AND m.context_source = 'unknown';

-- 任务主回应（历史）：修改/撤回会清空当前提交的 response_id，旧回应仍由追加式
-- revision 的 response_id/student_id 权威记录。深链孩子、园所与家长关系必须同时吻合，
-- 否则保持 unknown，不能凭reference_id 猜孩子。
UPDATE messages m
INNER JOIN task_checkin_revisions rv ON rv.response_id = m.reference_id AND rv.deleted_at IS NULL
INNER JOIN parent_tasks t ON t.id = rv.task_id AND t.deleted_at IS NULL
INNER JOIN students st ON st.id = rv.student_id AND st.deleted_at IS NULL
INNER JOIN student_parents sp ON sp.student_id = st.id AND sp.user_id = m.user_id AND sp.deleted_at IS NULL
SET m.context = 'child',
    m.kindergarten_id = t.kindergarten_id,
    m.student_id = st.id,
    m.context_source = 'task'
WHERE m.deleted_at IS NULL
  AND m.type = 'task'
  AND m.title LIKE '老师回应了：%'
  AND m.reference_id > 0
  AND rv.event_type IN ('modified', 'withdrawn')
  AND rv.kindergarten_id = t.kindergarten_id
  AND st.kindergarten_id = t.kindergarten_id
  AND CAST(SUBSTRING_INDEX(SUBSTRING_INDEX(m.action_path, 'student_id=', -1), '&', 1) AS UNSIGNED) = st.id
  AND m.context = 'unknown'
  AND m.kindergarten_id = 0
  AND m.student_id = 0
  AND m.context_source = 'unknown';

-- 班级相册：深链孩子必须同时是相册参与者与当前收件家长的孩子。
UPDATE messages m
INNER JOIN albums a ON a.id = m.reference_id AND a.deleted_at IS NULL
INNER JOIN students st ON st.id = CAST(SUBSTRING_INDEX(SUBSTRING_INDEX(m.action_path, 'student_id=', -1), '&', 1) AS UNSIGNED)
INNER JOIN album_students als ON als.album_id = a.id AND als.student_id = st.id AND als.deleted_at IS NULL
INNER JOIN student_parents sp ON sp.student_id = st.id AND sp.user_id = m.user_id AND sp.deleted_at IS NULL
SET m.context = 'child',
    m.kindergarten_id = a.kindergarten_id,
    m.student_id = st.id,
    m.context_source = 'album'
WHERE m.deleted_at IS NULL
  AND m.type = 'album'
  AND m.title = '班级相册已更新'
  AND st.deleted_at IS NULL
  AND st.kindergarten_id = a.kindergarten_id
  AND als.kindergarten_id = a.kindergarten_id
  AND m.context = 'unknown'
  AND m.kindergarten_id = 0
  AND m.student_id = 0
  AND m.context_source = 'unknown';

-- +goose Down
ALTER TABLE messages
    DROP KEY idx_messages_scope,
    DROP COLUMN context_source,
    DROP COLUMN student_id,
    DROP COLUMN kindergarten_id,
    DROP COLUMN context;
