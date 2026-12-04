# Release certification: iSaveCloud MDM

**Status: NOT CERTIFIED FOR PRODUCTION.** The service, database, protocol handling, workers, platform integration, subscription enforcement and dashboard are implemented and verified by automated tests against real PostgreSQL and real Redis. The release gates that need real Apple/Google provisioning, real devices, independent security review and privacy sign-off are **open**. This document records exactly what is evidenced and what is not, so nobody has to infer it.

Assessment date: 2026-11-30. Environment: Windows 11, Node 22, PostgreSQL 18 (the platform's development database), Redis 7.4, Prisma 5.22.

## 1. What was verified, and how

| Evidence | Result |
|---|---|
| MDM service: `jest --runInBand` (14 suites) | **199 / 199 passed** (2026-11-30, after the final change) |
| Platform bridge: `apps/api` `test/mdm-bridge.integration.test.js` (isolated `isavecloud_test` database) | **13 / 13 passed** (last run before the R1 changes) |
| Migration encoding guard: `apps/api/test/migrations-encoding.test.js` | 16 / 16 passed |
| Certification harness: `test/unit/certification.spec.ts` (guards, signed report chain, rehearsal against a **simulated** API) | passed; **not device evidence** |
| Production build `tsc -p tsconfig.build.json` | no errors |
| Web app `tsc --noEmit` | no errors |
| Live run: MDM service + API + web, real login, dashboard page, enrollment dialog, populated device cards | worked; no API errors |

### MDM service suites
* **unit** (`plist`, `mdm-signature`, `capabilities`, `android-policy`, `entitlements`, `platform`, `enrollment-profile`): protocol hardening, CMS signature verification, ownership/BYOD capability rules, Android state machine, plan rules, token and config checks, envelope encryption and rotation, audit chain, profile and identity contents.
* **`db.spec`** (real PostgreSQL): migrations applied with unchanged checksums; row-level security isolates tenants and refuses cross-tenant writes; BYOD constraints; audit is append-only and tamper-evident; command terminal states and identity are immutable; database refuses self-approval; idempotency is per requester; outbox is transactional, de-duplicated, `SKIP LOCKED`, bounded retries then dead-letter.
* **`apple.e2e`**: a simulated iPhone installs the issued profile and signs requests like iOS: enrollment, Authenticate, TokenUpdate, inventory, lock/Lost Mode/restart, NotNow, errors, replays, check-out; company vs BYOD; tampered/foreign/unbound signatures, wrong UDID, hostile/oversize/malformed plists, one-time links; plan limits, lapsed subscription, downgrade between queue and send; APNs unregistered/rate-limited/rejected; expiry.
* **`android.e2e`**: fake Android Management API and signed Pub/Sub pushes: enterprise binding, work-profile vs fully-managed enrollment, state read back from the provider, trust events, commands and operation results, polling fallback, erase with dual approval, ownership/mode mismatch blocked, unknown device ignored, session single-use, push authentication and de-duplication.
* **`security.e2e`**: authentication failures, revoked/deleted/suspended accounts, mixed session ids, header spoofing, tenant isolation and IDOR, approver limits, step-up, dispute freeze, dispatch-time re-checks (suspension, lost verification), input abuse (including a missing id that would have matched "any device"), idempotency, cancellation, audit coverage and chain integrity.
* **`queue.spec`** (real Redis): BullMQ wiring, retry with backoff, bounded attempts, dead-letter queue, de-duplication per wake round.
* **Android event lease** (`android.e2e`, real PostgreSQL): concurrent claims, single winner, expired-lease recovery, stale-token fencing and replay after completion. The lease migration must be applied in the tested environment for this evidence to be current.

### Defects found by this testing and fixed
1. A command request without a `deviceId` was treated by Prisma as "no filter" and acted on the user's first device. All ids, enums and parameters are now validated before use.
2. Timestamps from the platform (`timestamp without time zone`) were read as UTC, making fresh step-up proof look hours old. Ages and trial expiry are now computed inside PostgreSQL; MDM tables use `timestamptz`.
3. After an APNs wake-up the command was hidden from the device for two minutes (the retry field was reused for pacing). Wake pacing now has its own column.
4. A personal device was told to "upgrade your plan" for an action no plan can unlock. The privacy refusal now takes precedence.
5. A Google enterprise could in principle be claimed by two tenants; the name is now unique.
6. The API bridge wrote to snake_case columns the real database does not have (the platform normally hides this behind a compatibility wrapper).
7. Graceful shutdown threw on a connection BullMQ had already closed.
8. Nest tried to inject the secret provider's test-only constructor parameters.

## 2. What is NOT evidenced (open gates)

These need things this repository and this machine do not have. Each is a **[ ]** or **[~]** in `PRODUCTION_CLOSURE.md`.

1. **Real Apple behaviour.** The Apple flow is tested with a simulated device. It has not run on real iOS/iPadOS (User Enrollment with a Managed Apple ID, supervised devices, real APNs, real MDM payload acceptance). Optional profile signing is implemented and tested for a valid CMS signature, not for how iOS displays it.
2. **Apple Business Manager / ADE.** Not implemented. Self-service ADE is refused.
3. **Real Google behaviour.** Tested against a fake Android Management API. Not run against a real enterprise, real enrollment tokens/QR, real policy application, real Pub/Sub. The Lost Mode, lock, reboot and delete command mappings follow the API's documentation and are unverified on hardware; Device Owner and policy readback are asserted from fixtures.
4. **Secrets and KMS.** The Secret Manager adapter is tested with a fake fetcher only.
5. **Real-device matrix:** iOS BYOD, iOS supervised, Android work profile, Android fully managed. The harness and procedure are ready (`REAL_DEVICE_CERTIFICATION.md`, `npm run certify`); **no real device has been run**.
6. **Independent security review and penetration test;** formal threat model.
7. **Privacy/legal review** of the consent text, retention periods and the BYOD scope.
8. **Operations:** metrics/tracing/alerting, certificate-expiry alerts, backup/restore drill, Redis HA, load/soak/failover/DR tests, an incident-response exercise.
9. **Platform policy engine:** same-device restriction and the high-risk-score review now apply to MDM commands (tested). Full R7 attestation policy is still not consulted.
10. **Mobile app:** not integrated with MDM enrollment or management (not started: needs a screen wired into the custom dashboard navigation and a device to verify it).
11. **UI:** verified by hand in a browser against the live service; there is no automated UI test.
12. **Deployment rehearsal:** the container image now builds (`docker build`, 556 MB, runs as non-root `node`) and, run locally against the **development** database, applies migrations, starts and answers `/api/mdm/health`; unauthenticated `/devices` is 401. Not done: a staging deployment, image scanning/signing, a lockfile for reproducible installs (none exists because installs in this OneDrive folder fail), and observing the image's HEALTHCHECK reach `healthy` (it was still in its start period when checked).

## 3. Decisions a reviewer should know about
* The service is a separate NestJS process in the same repository (`isavecloud-mdm/`), using the platform database in its own schema, rather than being ported into the Express API. It is not an npm workspace member, so installing it does not alter the platform's lockfile.
* The platform's own account is the tenant. Multi-user organisations are modelled only as members/approvers of an owner's account; there is no separate organisation entity.
* Erase requires a second tenant member, so a single-owner account cannot erase a device until an approver is added. This is deliberate.
* Prisma 5.22 is used to match the monorepo (Prisma 6 engines could not be downloaded in this environment). The client is generated into `src/generated/client`.
* Local port: the documented default is 3600; that port was already in use on the development machine, so the live run used 3690 and `apps/web/.env.local` gained `MDM_SERVICE_URL=http://localhost:3690`.

## 4. Migration status
The additive `20261201000100_android_event_leases` migration is pending release. It extends `mdm.provider_event`; it does not create a second event ledger. The new integration case is authored but was not executable in the implementation environment because no PostgreSQL `DATABASE_URL` was configured. Do not mark PostgreSQL concurrency or full MDM certification as passed until the migration and `test/integration/android.e2e.spec.ts` run against the dedicated integration database.
The repository's `20261129000000_lost_mode_command_lifecycle` migration is **applied to the development database** (it had a UTF-8 byte-order mark that made PostgreSQL reject it; the BOM was removed and a guard test added). **It has not been applied anywhere else**: staging and production still need `prisma migrate deploy` through the normal release process.

## PCR-1 status update (2026-12-03)

**Milestone classification: MDM pathway implemented; production certification and full single-authority cutover pending.** The web Protection Center and native mobile lock action now resolve the tenant-owned MDM device and submit MDM `DeviceLock`; MDM applies the Android Enterprise or supervised Apple adapter. The MDM command catalog now requires full-control enrollment for whole-device lock. Admin Devices & Sessions and security-authorized Staff Tenant Action Center read the MDM tenant-action ledger; those views are read-only. Existing automation, recovery, and legacy API/R7 lock ingress paths still require migration to MDM or disablement before all lock requests can be said to use one authority.

Code checks run for this update: MDM service, web, and mobile TypeScript typechecks passed; API proxy/index/R7 JavaScript syntax checks passed. **No MDM/API integration, concurrency, or replay suites were run for this update. No provider credentials or physical Android/Apple devices were validated.** The historical results above are not current PCR-1 evidence.

The PCR-1 release checklist and initial certification report are [`PCR-1_RELEASE_CHECKLIST.md`](PCR-1_RELEASE_CHECKLIST.md) and [`PCR-1_CERTIFICATION_REPORT.md`](PCR-1_CERTIFICATION_REPORT.md). All ten certification gates are pending (**0/10 closed**). Production remains **NO-GO** until the evidence and approvals required by those documents are completed.

The earlier statement that the mobile app was not integrated refers to full MDM enrollment and management UI. The native app's lock action is now wired to the MDM API proxy; full enrollment integration and real-device certification remain open.
