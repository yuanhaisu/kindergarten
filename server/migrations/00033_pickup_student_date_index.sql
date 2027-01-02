-- +goose NO TRANSACTION
-- +goose Up
ALTER TABLE pickup_records
  ADD INDEX idx_pickup_records_student_date_active_type (student_id, date, deleted_at, type) VISIBLE,
  ALGORITHM=INPLACE,
  LOCK=NONE;

-- +goose Down
ALTER TABLE pickup_records
  DROP INDEX idx_pickup_records_student_date_active_type,
  ALGORITHM=INPLACE,
  LOCK=NONE;
