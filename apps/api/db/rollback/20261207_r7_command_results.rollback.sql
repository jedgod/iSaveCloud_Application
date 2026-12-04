-- Controlled recovery for 20261207_r7_command_results.sql. This is NOT an automatic down-migration.
--
-- Dropping r7.command_results permanently destroys every signed execution-evidence record in it. Before running this:
--   1. Take and verify a database backup.
--   2. Export the evidence:  \copy (SELECT * FROM r7.command_results) TO 'r7_command_results.csv' CSV HEADER
--   3. Get explicit approval to lose the evidence, then run this file with the guard released in the SAME session:
--        SET r7.allow_evidence_loss = 'yes';
--        \i db/rollback/20261207_r7_command_results.rollback.sql
-- With the table empty no guard is needed. The existing R7 tables, receipts and audit chain are never touched.
--
-- Reverse dependency order: triggers, then the trigger function, then the table.
BEGIN;
DO $$
BEGIN
  IF to_regclass('r7.command_results') IS NOT NULL
     AND (SELECT count(*) FROM r7.command_results) > 0
     AND COALESCE(current_setting('r7.allow_evidence_loss', true), '') <> 'yes' THEN
    RAISE EXCEPTION 'r7.command_results holds evidence. Export it, get approval, then SET r7.allow_evidence_loss = ''yes'' in this session.';
  END IF;
END $$;
-- The append-only triggers would block removing rows, but DROP TABLE does not fire them; they are dropped first so the order is explicit.
DROP TRIGGER IF EXISTS r7_command_results_no_truncate ON r7.command_results;
DROP TRIGGER IF EXISTS r7_command_results_no_change ON r7.command_results;
DROP FUNCTION IF EXISTS r7.command_results_append_only();
DROP TABLE IF EXISTS r7.command_results;
COMMIT;
