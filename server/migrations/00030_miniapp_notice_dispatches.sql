-- +goose NO TRANSACTION
-- +goose Up
-- One live publication attempt per notice. Keep completed/replaced attempts
-- independent of business soft deletes. Never backfill authority for old jobs.
CREATE TABLE IF NOT EXISTS miniapp_notice_dispatches (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  kindergarten_id BIGINT UNSIGNED NOT NULL,
  notice_id BIGINT UNSIGNED NOT NULL,
  actor_id BIGINT UNSIGNED NOT NULL,
  origin VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  proof CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  state VARCHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  reason VARCHAR(32) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at DATETIME(3) NOT NULL,
  updated_at DATETIME(3) NOT NULL,
  active_notice_id BIGINT UNSIGNED GENERATED ALWAYS AS (IF(state=_ascii'queued',notice_id,NULL)) STORED,
  PRIMARY KEY(id),
  UNIQUE KEY uq_dispatch_active(active_notice_id),
  KEY idx_dispatch_history(kindergarten_id,notice_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

DROP PROCEDURE IF EXISTS kg_check_miniapp_notice_dispatches;
-- +goose StatementBegin
CREATE PROCEDURE kg_check_miniapp_notice_dispatches()
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema=DATABASE()
      AND table_name='miniapp_notice_dispatches' AND engine='InnoDB')
    OR (SELECT COUNT(*) FROM information_schema.columns WHERE table_schema=DATABASE()
      AND table_name='miniapp_notice_dispatches')<>11
    OR COALESCE((SELECT GROUP_CONCAT(CONCAT(column_name,':',column_type) ORDER BY ordinal_position)
      FROM information_schema.columns WHERE table_schema=DATABASE() AND table_name='miniapp_notice_dispatches'
      AND is_nullable='NO' AND extra=IF(column_name='id','auto_increment','')
      AND (column_name NOT IN ('state','origin','reason','proof') OR collation_name='ascii_bin')),'') <>
      'id:bigint unsigned,kindergarten_id:bigint unsigned,notice_id:bigint unsigned,actor_id:bigint unsigned,origin:varchar(16),proof:char(64),state:varchar(16),reason:varchar(32),created_at:datetime(3),updated_at:datetime(3)'
    OR NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=DATABASE()
      AND table_name='miniapp_notice_dispatches' AND column_name='active_notice_id'
      AND column_type='bigint unsigned' AND is_nullable='YES' AND extra='STORED GENERATED'
      AND BINARY REPLACE(REPLACE(generation_expression,' ',''),CHAR(96),'') IN
          ('if((state=_ascii''queued''),notice_id,NULL)',
           CONCAT('if((state=_ascii',CHAR(92,39),'queued',CHAR(92,39),'),notice_id,NULL)')))
    OR COALESCE((SELECT GROUP_CONCAT(CONCAT(index_name,'.',column_name) ORDER BY index_name,seq_in_index)
      FROM information_schema.statistics WHERE table_schema=DATABASE() AND table_name='miniapp_notice_dispatches'
      AND non_unique=0 AND sub_part IS NULL),'') <> 'PRIMARY.id,uq_dispatch_active.active_notice_id'
    OR EXISTS (SELECT 1 FROM information_schema.statistics WHERE table_schema=DATABASE()
      AND table_name='miniapp_notice_dispatches' AND non_unique=0 AND (sub_part IS NOT NULL OR column_name IS NULL))
    OR EXISTS (SELECT 1 FROM information_schema.referential_constraints WHERE constraint_schema=DATABASE()
      AND table_name='miniapp_notice_dispatches')
  THEN
    SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Dedicated dispatch shape mismatch. Preserve prior attempts and review before retry';
  END IF;
END
-- +goose StatementEnd
CALL kg_check_miniapp_notice_dispatches();
DROP PROCEDURE kg_check_miniapp_notice_dispatches;

-- +goose Down
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Preserve dedicated notice history and outstanding attempts';
