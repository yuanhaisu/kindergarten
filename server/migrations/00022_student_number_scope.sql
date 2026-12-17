-- +goose Up
-- MySQL 8.0.13+. An empty number is unassigned. Deleted students keep their numbers.
-- Duplicates deliberately abort this single ALTER without rewriting family records.
ALTER TABLE students
  ADD UNIQUE INDEX uk_students_kg_number (kindergarten_id, (NULLIF(TRIM(student_no), '')));

-- +goose Down
ALTER TABLE students DROP INDEX uk_students_kg_number;
