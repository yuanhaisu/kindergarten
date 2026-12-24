-- +goose Up
-- Old manual and roster tags are indistinguishable. Never infer confirmation from a recipient list.
ALTER TABLE growth_media_students
  ADD COLUMN manual_confirmed TINYINT(1) NOT NULL DEFAULT 0;

-- +goose Down
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Growth photo confirmation provenance requires forward migration';
