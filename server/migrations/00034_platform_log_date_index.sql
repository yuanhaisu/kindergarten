-- 平台审计按日期检索。平台列表仍按 id 倒序分页。
-- +goose NO TRANSACTION

-- +goose Up
ALTER TABLE platform_operation_logs
  ADD INDEX idx_platform_log_deleted_at_created_at (deleted_at, created_at) VISIBLE,
  ALGORITHM=INPLACE,
  LOCK=NONE;

-- +goose Down
ALTER TABLE platform_operation_logs
  DROP INDEX idx_platform_log_deleted_at_created_at,
  ALGORITHM=INPLACE,
  LOCK=NONE;
