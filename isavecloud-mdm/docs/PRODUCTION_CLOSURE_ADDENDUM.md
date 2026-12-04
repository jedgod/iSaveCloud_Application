# R2 Production Closure Addendum: monitoring, alerting, backups, CI

This extends the R2 service. It does not replace the Apple MDM protocol, the Android Enterprise integration, the command lifecycle, subscription enforcement, tenant authorization or the recovery bridge. Code here can monitor, alert, back up and gate releases. It cannot manufacture real-device certification, Apple or Google credentials, a penetration-test result or legal approval; those remain evidence-based gates.

## What exists, and how far it is verified

| Item | Where | Verified how | Not yet verified |
|---|---|---|---|
| Prometheus metrics (HTTP, command results, provider errors) | `src/ops/` | Unit tests; an end-to-end test through the real app proves the scrape endpoint is authenticated and that an acknowledged Android lock is counted once, not on SENT, and not twice on a replayed result | A real Prometheus scraping it; Apple-side counters under a real APNs failure |
| Metrics token required in production | `src/config/production-config.ts` | Unit test | A real production boot |
| Health check with alert delivery | `scripts/check-health.js` | Unit tests against fake health and webhook servers: unreachable, unhealthy, credentials, dead letters, de-duplication, recovery | A real incident-management webhook; a real scheduler |
| Prometheus alert rules | `ops/prometheus/mdm-alerts.yml` | Reviewed against the metric names the service actually exports | Loading into Prometheus, thresholds under real load |
| Encrypted PostgreSQL backup and check | `scripts/backup-postgres.sh`, `scripts/verify-backup.sh` | **Run for real** on a local scratch PostgreSQL 18 cluster (see "Restore drill results"): the backup was produced encrypted with no plaintext left behind, and the script refuses a role that cannot bypass row-level security | An off-site copy; a run against staging or production-shaped data |
| Restore drill | `scripts/restore-dr-drill.js` (`npm run ops:dr:restore`) | **Run for real** end to end on the same scratch cluster, plus four failure cases and 15 unit tests | A run on a dedicated recovery host with a real backup; Redis, KMS, provider and application-level recovery |
| CI workflow | `.github/workflows/mdm-quality.yml` | Typecheck passed locally; the unit tests (111) passed with **no database reachable**, which is what the job relies on | Prisma validate, the production build, `npm audit` and both Docker steps were **not run** here; and no green run on GitHub (see gaps below) |

## Decisions and corrections made while integrating

- **Metrics are optional dependencies of the dispatcher and lifecycle** (`@Optional()`), so existing constructors and tests are unchanged. `OpsModule` is global so production always has them.
- **Command results are recorded at the single guarded state transition** (`CommandLifecycleService.finish`), when the row actually changed, and **incremented only after that transaction has committed** (`claimNext`, `applyResult` and `expireDue` each flush after their transaction returns). A replayed or late result changes nothing and is not counted; a requeue (`NotNow`) is not a result; a rollback leaves no phantom count. Expired commands are counted too, which the failure-rate alert relies on. No second state change was added for instrumentation. `test/unit/command-lifecycle-metrics.spec.ts` proves each of these without a database.
- **The health script alerts when the service is unreachable.** The first draft only threw an error in that case, so the most important failure produced no alert. That is fixed and tested.
- **Alert rule names match the exported metrics.** Default process metrics are prefixed `isavecloud_mdm_`, so the memory rule uses `isavecloud_mdm_process_resident_memory_bytes`.
- **A command-failure-rate rule was added** (ERROR or EXPIRED above half of finished commands).
- **The CI workflow was changed from the draft:** no `cache: npm` (it needs a lockfile that does not exist), `DATABASE_URL` supplied to the Prisma steps, and only typecheck, unit tests and build run (see below).

## Restore drill results (2026-12-01, local scratch cluster)

The drill was exercised against a throwaway PostgreSQL 18 cluster on loopback (`127.0.0.1:54329`), with the platform schema (no rows), the two real MDM migrations, and a few seeded rows. The cluster and every scratch file were deleted afterwards. The log is kept outside the repo.

| Step | Result |
|---|---|
| `backup-postgres.sh` with a BYPASSRLS role | Encrypted backup and checksum created; **0 plaintext dumps left** |
| `backup-postgres.sh` with the application role | **Refused** (exit 1, 0 files produced) |
| `verify-backup.sh` | Checksum OK; archive structure readable |
| `restore-dr-drill.js` | Checksum, decrypt, archive check, restore into a new database: all PASS. **2/2 migration checksums matched the repository. 12/12 critical tables present.** Restored counts matched the seed exactly: 1 tenant, 2 devices, 3 audit events, 1 outbox row |
| Cleanup | **0 leftover drill databases, 0 leftover decrypted dumps**, including after a failed run |
| Failure: one byte of the backup flipped | Stopped at the checksum, no database created |
| Failure: wrong age identity | Stopped at decryption, no database created |
| Failure: host not on the allow-list | Refused, no database created |
| Failure: URL pointing at an application database | Refused, no database created |

### What the drill found (act on this)

1. **The application role cannot take a backup.** The `mdm` tables use `FORCE ROW LEVEL SECURITY`, and the app role (`isavecloud`) has no `BYPASSRLS`, so `pg_dump` is refused. Only a superuser or a role with `BYPASSRLS` can read every tenant's rows. The backup script now requires a separate `BACKUP_DATABASE_URL` and checks the role first.
2. **Do not "fix" that with `pg_dump --enable-row-security`.** With no tenant context set, it dumps the tables **empty without any error**. A backup like that restores cleanly and contains nothing. The restore drill's row counts are what catch this class of failure; an empty restore is not a pass.
3. **The restore role needs the same privilege,** because loading rows into forced-RLS tables is itself subject to the policies. `DRILL_ADMIN_DATABASE_URL` therefore needs `CREATEDB` and a superuser or `BYPASSRLS` role, on a dedicated recovery host only.
4. **A restore re-validates foreign keys.** Rows whose platform user is missing make the restore fail. In production that means the MDM backup must be taken together with the platform tables it references, which the full-database dump does, and which a schema-only or MDM-only dump would not.

### What this still does not prove

The drill covers **database** recovery only. It does not prove Redis and BullMQ queue recovery, recovery of the KMS-held data key (without it the encrypted columns are unreadable even after a perfect restore), Apple or Google provider connectivity, or that the restored application starts and serves traffic. It has not been run against production-shaped data or on a real recovery host. Row counts are checked for printing, not compared with the source. Comparing them, and verifying the audit-event hash chain after a restore, are worthwhile next additions.

## Known gaps before the CI workflow can be a release gate

1. There is **no `package-lock.json`** in `isavecloud-mdm`. Commit a reviewed lockfile and switch to `npm ci`. Until then dependency resolution is not reproducible.
2. The **integration tests** need the platform's `public` tables, because a tenant is a platform account. The workflow does not create them, so it does not run integration tests. A fixture that applies the platform migrations to the CI database is needed.
3. `prom-client` 15.x prints a deprecation notice at install time (the project names a successor). It works; schedule a deliberate migration instead of ignoring it.
4. `npm audit --audit-level=high` can fail the build on a transitive advisory. Treat each failure as a real decision, not noise.

## Operations checklist (to run in staging)

- [ ] Commit `package-lock.json`; `npm ci` succeeds.
- [ ] Set `MDM_METRICS_TOKEN` (`openssl rand -hex 32`), mount it as a secret, and scrape `/api/mdm/ops/metrics` over the private network only. Never route that path through the public tunnel or load balancer.
- [ ] Load the alert rules into Prometheus and confirm routing delivers a test alert and its resolution.
- [ ] Schedule `npm run ops:health` every five minutes with a persistent `MDM_ALERT_STATE_FILE`.
- [ ] Create the dedicated backup role (read-only, `BYPASSRLS`) and set `BACKUP_DATABASE_URL`; never use the application role.
- [ ] Run `backup-postgres.sh` against staging; copy the result off-site; keep the `age` identity off the backup host.
- [ ] Run `verify-backup.sh`, then `npm run ops:dr:restore` **on a dedicated recovery host** with that backup, and keep the output as evidence. (Done once on a local scratch cluster; not yet on a recovery host.)
- [ ] Verify Redis persistence and queue recovery after a restart.
- [ ] Staging smoke tests, dashboards, and an incident exercise.

## External gates (code cannot close these)

- [ ] Real Apple MDM push certificate and APNs
- [ ] Real iOS BYOD and supervised iOS devices
- [ ] Real Android work-profile and fully managed devices (none has enrolled yet)
- [ ] Google Android Management API and Pub/Sub on hardware (the enterprise is bound and the push subscription exists; no notification from a real device has been seen)
- [ ] Independent security assessment and penetration test
- [ ] Privacy and legal review, consent approval
- [ ] Load, soak, failover and disaster-recovery exercises
- [ ] Formal release approval

## Release policy

A simulated device test is not a real-device certification. A provider accepting a push is not proof that a device executed a command. A queued command is not a successful command. A backup file is not a verified recovery until a restore test has succeeded. Do not describe a deployment as production-certified while any applicable external gate is open.
