# ARPE migration verification

**Target:** isolated local database `isavecloud_test`
**PostgreSQL:** 18.3
**Applied:** 2026-12-01 (America/New_York); **rechecked:** 2026-12-02 (America/New_York)

The MDM service uses its checked, ordered SQL migration runner (`npm run db:migrate` / `npm run db:status`), not Prisma Migrate. It records names and SHA-256 checksums in `mdm._migrations`.

## Applied MDM migrations

| Migration | Applied at (local DB time) | SHA-256 checksum |
|---|---|---|
| `20261130000100_init_mdm` | 2026-12-01 21:31:44.012612 -05 | `d694945744ebbbdbc9be16751530e6b97953da7705ee2bb59e0b058bf01bbcf2` |
| `20261130000200_tenant_members` | 2026-12-01 21:31:44.584113 -05 | `07a533bc673d60f275bdaa438f5cd3655a1a9b34a1b6055f1e3033f96635240d` |
| `20261201000100_android_event_leases` | 2026-12-01 21:31:44.619309 -05 | `e430555a3d9f409a117e952255b523ca4033d15afdc7ffe6d17830f8e903d17b` |

On 2026-12-02, `npm run db:migrate` and `npm run db:status` both returned no pending migrations. The command's `applied` array is migrations applied during that invocation; the ledger query confirms these three were already applied. The database identity/version command `npx prisma db execute --stdin --schema prisma/schema.prisma` completed successfully against `isavecloud_test`. The lease migration is additive and preserves existing provider-event rows and identifiers.

Database identity/version was verified with:

```sql
SELECT current_database(), current_timestamp, version();
```

Result: `isavecloud_test`, PostgreSQL `18.3`.

## Deployment note

This is not evidence that staging or production has the migration. Apply it through the normal deployment workflow and check that environment's `mdm._migrations` ledger before enabling the updated worker. Do not drop these columns during application rollback; the older app can operate with the additive columns present.
