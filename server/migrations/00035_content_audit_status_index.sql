-- 园方内容审核按状态筛选并按提交时间、ID 倒序分页。
-- +goose NO TRANSACTION

-- +goose Up
ALTER TABLE content_audits
  ADD INDEX idx_content_audits_garden_status_created_at (kindergarten_id, deleted_at, status, created_at) VISIBLE,
  ALGORITHM=INPLACE,
  LOCK=NONE;

-- +goose Down
ALTER TABLE content_audits
  DROP INDEX idx_content_audits_garden_status_created_at,
  ALGORITHM=INPLACE,
  LOCK=NONE;
