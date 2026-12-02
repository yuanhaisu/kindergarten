-- +goose Up
ALTER TABLE parent_tasks
    ADD COLUMN allow_late_submission BOOLEAN NOT NULL DEFAULT FALSE AFTER allow_public;

-- +goose Down
ALTER TABLE parent_tasks
    DROP COLUMN allow_late_submission;
