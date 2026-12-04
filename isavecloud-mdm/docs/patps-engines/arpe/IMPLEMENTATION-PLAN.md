# ARPE / Android provider-event lease plan

**Branch:** `feature/patps-arpe`
**Baseline:** `main` remains untouched.
**Status:** implementation and local PostgreSQL integration gates pass; production release gates remain open.

## Design and implementation

The work extends the existing `mdm.provider_event` ledger. It does not add another event table, MDM service, or policy engine.

1. **Persist lease state:** add event status/type, attempts, retry time, owner/token, expiry, bounded error code and timestamps through additive migration `20261201000100_android_event_leases`.
2. **Claim atomically:** register with `INSERT ... ON CONFLICT DO NOTHING`, lock the event row using PostgreSQL `FOR UPDATE`, and use `clock_timestamp()` for expiry/readiness decisions. The insert conflict path is required because concurrent first deliveries can race.
3. **Fence processing:** every Android event gets a unique worker token. Renew/complete/fail operations require that token. Tenant data writes caused by a Pub/Sub event run in `asTenantWithEventLease`, which locks and validates the event row in the same transaction, then checks/extends the lease immediately before commit. A lost fence rolls back the tenant writes.
4. **Recover crashed workers:** an MDM recovery worker requeues expired events or moves exhausted events to `DEAD_LETTER`; Pub/Sub redelivery can claim due work.
5. **Keep provider safeguards:** event processing continues through the existing enterprise, enrollment, ownership, reconciliation and command policy paths.

## Verification sequence and outcome

| Gate | Outcome |
|---|---|
| Branch and baseline | On `feature/patps-arpe`; `main` not changed. |
| MDM migrations | All three MDM migrations applied to isolated `isavecloud_test`; status reports none pending. |
| PostgreSQL lease cases | Pass: concurrent claim winner, renewal, expired recovery/reclaim, stale worker rejection, fenced write rollback, retry delay, maximum attempts/dead letter. |
| Android MDM end-to-end | Pass: 21/21 tests against PostgreSQL 18.3 and fake Android Management API. |
| Full MDM integration | Pass: 111/111 tests across 6 suites. |
| Static checks | TypeScript typecheck and Prisma schema validation pass. |
| Real provider/device certification | Still open; these tests use the fake Android Management API. |

Detailed observed results are in [POSTGRES-INTEGRATION-RESULTS.md](POSTGRES-INTEGRATION-RESULTS.md) and [MIGRATION-VERIFICATION.md](MIGRATION-VERIFICATION.md). Release status is in [RELEASE-GATE-REPORT.md](RELEASE-GATE-REPORT.md).

## Remaining release work

- Run CI and security/build pipelines on the pushed branch.
- Perform the independent review and required code-owner review.
- Run Google Android Enterprise enrollment/policy/command checks on an approved real enterprise and device.
- Open a release pull request only after those gates are accepted. Do not merge this branch into `main` before then.
