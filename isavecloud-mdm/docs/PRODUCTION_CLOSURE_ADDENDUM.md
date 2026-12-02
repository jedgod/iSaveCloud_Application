# R2 Production Closure Addendum: monitoring, alerting, backups, CI

This extends the R2 service. It does not replace the Apple MDM protocol, the Android Enterprise integration, the command lifecycle, subscription enforcement, tenant authorization or the recovery bridge. Code here can monitor, alert, back up and gate releases. It cannot manufacture real-device certification, Apple or Google credentials, a penetration-test result or legal approval; those remain evidence-based gates.

## What exists, and how far it is verified

| Item | Where | Verified how | Not yet verified |
|---|---|---|---|
| Prometheus metrics (HTTP, command results, provider errors) | `src/ops/` | Unit tests; an end-to-end test through the real app proves the scrape endpoint is authenticated and that an acknowledged Android lock is counted once, not on SENT, and not twice on a replayed result | A real Prometheus scraping it; Apple-side counters under a real APNs failure |
| Metrics token required in production | `src/config/production-config.ts` | Unit test | A real production boot |
| Health check with alert delivery | `scripts/check-health.js` | Unit tests against fake health and webhook servers: unreachable, unhealthy, credentials, dead letters, de-duplication, recovery | A real incident-management webhook; a real scheduler |
| Prometheus alert rules | `ops/prometheus/mdm-alerts.yml` | Reviewed against the metric names the service actually exports | Loading into Prometheus, thresholds under real load |
| Encrypted PostgreSQL backup and check | `scripts/backup-postgres.sh`, `scripts/verify-backup.sh` | Not run in this environment (needs `pg_dump`, `age`) | A backup, an off-site copy, and a **restore drill** into an isolated database |
| CI workflow | `.github/workflows/mdm-quality.yml` | Typecheck passed locally; the unit tests (111) passed with **no database reachable**, which is what the job relies on | Prisma validate, the production build, `npm audit` and both Docker steps were **not run** here; and no green run on GitHub (see gaps below) |

## Decisions and corrections made while integrating

- **Metrics are optional dependencies of the dispatcher and lifecycle** (`@Optional()`), so existing constructors and tests are unchanged. `OpsModule` is global so production always has them.
- **Command results are counted inside the single guarded state transition** (`CommandLifecycleService.finish`), after the row actually changed. A replayed or late result changes nothing and is not counted. There is no second state change added for instrumentation. The counter increments before the transaction commits, so a rollback after that point could over-count by one; this is rare and does not affect state.
- **The health script alerts when the service is unreachable.** The first draft only threw an error in that case, so the most important failure produced no alert. That is fixed and tested.
- **Alert rule names match the exported metrics.** Default process metrics are prefixed `isavecloud_mdm_`, so the memory rule uses `isavecloud_mdm_process_resident_memory_bytes`.
- **A command-failure-rate rule was added** (ERROR or EXPIRED above half of finished commands).
- **The CI workflow was changed from the draft:** no `cache: npm` (it needs a lockfile that does not exist), `DATABASE_URL` supplied to the Prisma steps, and only typecheck, unit tests and build run (see below).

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
- [ ] Run `backup-postgres.sh`; copy off-site; keep the `age` identity off the backup host.
- [ ] Run `verify-backup.sh`, then **restore into an isolated database** and check the `mdm` schema.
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
