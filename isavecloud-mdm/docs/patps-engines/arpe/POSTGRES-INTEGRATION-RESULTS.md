# ARPE PostgreSQL integration results

**Final verification:** 2026-12-02 (America/New_York)
**Branch:** `feature/patps-arpe`
**Database:** `isavecloud_test` (isolated local test database; PostgreSQL 18.3). No application/production database was migrated for these runs.

## Results

| Check | Result |
|---|---|
| Android Enterprise end-to-end suite | **21 passed, 0 failed** |
| Full MDM integration suite | **111 passed, 0 failed; 6 suites passed** |
| `npm run typecheck` | Passed |
| `npm run prisma:validate` | Passed |

The final full-suite command was `npm run test:integration -- --config .jest-local.config.cjs --runInBand --json`; the temporary config supplied the missing lodash subpath mapping and set ts-jest diagnostics false, matching the repository Jest configuration. Result: 6 suites and 111 tests passed. The suite includes lease race, recovery, fencing, retry, replay, ownership, enrollment, Android policy and existing MDM regression scenarios.

## Lease evidence

- Two simultaneous claims for a new event result in exactly one `CLAIMED` lease; the competitor observes the active lease.
- Renewal advances the lease expiry.
- An expired lease can be recovered and reclaimed by another worker.
- The old token cannot complete after the lease is reclaimed.
- The event result transaction writes a marker, expires its lease, then fails its final fence check. PostgreSQL rolls the transaction back and the marker is absent afterward.
- A retry is not claimable before `next_attempt_at`; after the configured final attempt, failure records `DEAD_LETTER` and subsequent deliveries do not claim it.
- The Pub/Sub duplicate-delivery scenario remains idempotent.

## Test-database preparation and runtime notes

The existing local `isavecloud_test` database lacked several platform baseline objects used by the integration suite. Before the final run, the test database was prepared with the missing `users.operations_suspended` column, the repository's `apps/api/db/migrations/20261124_r7_zero_trust.sql` migration, and the platform ownership-dispute table/index. These changes were limited to `isavecloud_test`.

The MDM dependency directory is a shared external symlink and lacked `lodash/get`, which `@nestjs/config` requires. A temporary Jest config mapped `lodash/*` to the repository's already-installed lodash package and used the repo's configured ts-jest diagnostics setting. The generated Prisma library was also locked by a running local service, so a temporary client was generated from the current MDM schema to an alternate ignored path during test execution. Those local harness changes and the temporary client were removed/restored after testing; neither is part of the implementation commit.

An earlier run before preparing the platform test baseline reported 108/111 because three platform objects were missing from the test database. After test-only preparation, the final run on 2026-12-02 passed 111/111.

## Limits

This is local PostgreSQL evidence with a fake Android Management API. It does not establish Google production access, real-device enrollment, policy application, Pub/Sub delivery, load/failover behavior, or independent security review.
