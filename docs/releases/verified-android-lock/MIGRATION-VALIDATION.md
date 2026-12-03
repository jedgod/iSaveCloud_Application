# Migration validation: `20261207_r7_command_results.sql`

Status: **validated on disposable databases.** Not applied to the development database or any shared database.

Run it again with:

```
cd apps/api
ADMIN_WORKSPACE_TEST_DATABASE_URL=<a PostgreSQL URL whose role can create databases> \
  npx jest test/r7-command-results-migration.integration.test.js test/r7-command-results.integration.test.js
```

The tests create their own databases, apply the real R7 migrations, and drop the databases afterwards. They never read or write the database named in the URL.

## What the migration does

- Creates one table, `r7.command_results`, one trigger function and two triggers on it.
- Does not alter, lock, rewrite or delete anything in an existing table.
- Is idempotent (`IF NOT EXISTS`, `CREATE OR REPLACE`, `DROP TRIGGER IF EXISTS`).
- Depends on `20261124_r7_zero_trust.sql` only. The file date (`20261207`) does not matter to anything in the repository: migrations are applied by hand, not by a runner that sorts by filename.

## Results

Test file: `apps/api/test/r7-command-results-migration.integration.test.js` (3 tests, all passing).

| Check | Result |
| --- | --- |
| Fresh disposable database: migration applies | Passed. 1 table, 2 triggers, 1 function created. |
| Apply it a second and third time | Passed. Same objects, no error. |
| Database with representative R7 records (pending, leased, acknowledged, failed and expired commands; receipts; risk events; incident; alert; evidence; hash-chained audit) | Passed. |
| Every existing row unchanged after the migration | Passed. Row count and an MD5 over every row of all 10 existing R7 tables are identical before and after. |
| Audit chain still verifies | Passed (`verifyChain` ok before and after). |
| Existing acknowledgements still readable and valid | Passed. A different receipt for an acknowledged command is still refused (`RECEIPT_CONFLICT`). |
| Result accepted only for an acknowledged lock command | Passed. Refused for pending, expired and failed commands (`COMMAND_NOT_ACKNOWLEDGED`), for a location command (`RESULT_NOT_SUPPORTED`), and from the wrong device (`NOT_FOUND`). |
| Duplicate identical result | Passed. Idempotent, still one row. |
| Conflicting second result | Passed. Refused (`RESULT_CONFLICT`). |
| Missing key id (the result of failed request-signature verification) | Passed. Refused (`ATTESTATION_REQUIRED`). The signature check itself runs in R6 before this code and is covered by the R6 suite, not here. |
| Evidence observed before the acknowledgement | Stored as `not_verified` with the reason. This is the designed contract: the server records the evidence and its verdict instead of dropping it. |
| Incomplete evidence | Refused (`BAD_EVIDENCE`). |
| Trigger: UPDATE, direct DELETE, TRUNCATE | Passed. All refused. |
| Removing a device still works | Passed. The foreign-key cascade removes the evidence with its command. Direct deletes stay blocked. |
| Existing audit entries after new results | Passed. The earlier entries are an unchanged prefix, and the new entries chain correctly. |
| Full API test set | Passed. 15 suites, 113 tests, no regressions (the 14 reported earlier plus this validation suite). |

## Two defects found by this validation and fixed in the migration

1. **TRUNCATE was not blocked.** The trigger only covered `UPDATE OR DELETE`. A statement-level `BEFORE TRUNCATE` trigger was added, matching `r7.audit_chain`.
2. **Evidence would have blocked device removal.** `r7.commands` references `devices` with `ON DELETE CASCADE`, and the first version of the delete trigger refused the cascaded delete, so removing a device (for example account deletion) would have failed once any evidence existed. The trigger now allows a delete only when it is fired by the foreign-key cascade (`pg_trigger_depth() > 1`). Direct deletes stay refused.

## Rollback is a controlled recovery, not an automatic down-migration

File: `apps/api/db/rollback/20261207_r7_command_results.rollback.sql`. It is tested (test 3).

- Before the table holds evidence it can be dropped without approval.
- Once it holds evidence, dropping it destroys that evidence permanently. The script refuses unless the operator, in the same session, first exports the evidence and then runs `SET r7.allow_evidence_loss = 'yes'`.
- Reverse dependency order: the two triggers, the trigger function, then the table.
- It never touches the existing R7 tables, receipts or audit chain (verified).
- After a rollback the migration can be applied again.

## Before applying to any shared database

1. A verified, restorable backup exists.
2. The development (or target) database has been fingerprinted, and the migration has been applied to a restored copy of it first.
3. The 15 suites above pass.
4. Explicit approval is recorded for the environment.

None of these steps has been taken for a shared database.
