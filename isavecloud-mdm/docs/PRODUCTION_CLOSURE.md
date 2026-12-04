# Production closure checklist

Legend: **[x]** done and covered by an automated test that runs against real PostgreSQL (and real Redis where noted) · **[~]** implemented, but the part that matters can only be proven against real Apple/Google services or devices · **[ ]** not done.

Do not call a deployment production-ready until every **[~]** and **[ ]** that applies to it has been evidenced in the target environment. `RELEASE_CERTIFICATION.md` records the current status and what is still open.

## A. Platform provisioning (needs accounts and secrets this repository cannot hold)
- [ ] Apple MDM push certificate issued; stored in Secret Manager.
- [ ] APNs delivery tested with real enrolled devices; renewal continuity.
- [ ] ADE: Apple Business Manager server and token. *Automated enrollment profiles are not implemented; self-service ADE is refused.*
- [ ] Android enterprise created and bound; Android Management API enabled; least-privilege service account.
- [ ] Pub/Sub topic, authenticated push subscription pointing at `/api/mdm/android/events`.
- [~] Secret resolution (Secret Manager, mounted file) and envelope encryption: implemented and unit-tested with a fake fetcher; not run against a real Secret Manager.

## B. Protocol completeness
- [x] Apple plist parser/serializer with size, depth, content-type and DTD/XXE limits, and malformed-input tests.
- [x] Enrollment profile generation; one-time, expiring, hashed enrollment tokens; per-device identity issued by the identity CA and pinned.
- [x] `Mdm-Signature` (CMS) verification: tampered body, foreign CA, expired/not-yet-valid, wrong key, unbound identity, wrong UDID.
- [~] Authenticate, TokenUpdate, CheckOut, command polling, responses (Acknowledged / Error / NotNow): exercised end to end by a **simulated** device that signs like iOS. Not yet run on real iOS/iPadOS versions.
- [x] APNs wake-up client; outcomes classified (accepted / retry / device gone / rejected). A push `200` is never treated as command success. [~] real APNs not exercised.
- [x] Android: enterprise binding, enrollment tokens (work profile vs fully managed), baseline policies, state read back from the provider, Pub/Sub receiver with OIDC verification and message de-duplication, command dispatch, operation polling. [~] exercised with a fake Android Management API, not Google's.
- [x] Provider errors, rate limits (retried), revoked/invalid credentials (terminal and explained), offline devices (expiry), expired commands.

## C. Security and privacy
- [x] Platform token verification, live session/account/suspension check, no trust in headers. Tenant and user derived from claims only.
- [x] Device-protocol authentication, replay protection (terminal command states, one-time tokens, identifier/topic binding).
- [x] KMS-ready envelope encryption (AES-256-GCM, rotation); secrets are references only; redaction in audit and responses.
- [x] Tenant isolation: row-level security in PostgreSQL plus object-level authorization tests (IDOR, tenant header, approver limits).
- [x] BYOD controls as database constraints and application rules: no device-wide commands, no supervision flag, minimal inventory, no serial/unlock token, recorded consent, selective removal.
- [x] Step-up on high-risk actions; typed confirmation, plan gate and **second-person** approval for erase; DB refuses self-approval.
- [ ] Independent threat-model review and penetration test. (`SECURITY.md` is the engineering control inventory, not a substitute.)
- [ ] Privacy/legal review of the consent text, data retention periods and the BYOD scope.
- [ ] Incident-response exercise (`RUNBOOK.md` §7 is the starting procedure).

## D. Reliability and operations
- [x] BullMQ worker with bounded retries, exponential backoff and dead-letter queue, tested against real Redis (`queue.spec`). Idempotent job ids per wake round.
- [x] Transactional outbox: rolls back with the change, de-duplicated, `FOR UPDATE SKIP LOCKED` claims, bounded retries then `DEAD`.
- [x] Reconciliation sweep: expiry, re-wake pacing, Android operation polling, outbox relay.
- [x] Migrations: checksummed, transactional, idempotent runner; production refuses unsafe configuration.
- [ ] Backup and restore drill; Redis high availability and queue recovery under failure.
- [ ] Metrics, traces, error reporting and alert routing (structured logging only today).
- [~] Credential expiry: an hourly monitor reads the real expiry of the APNs certificate, identity CA and profile-signing certificate, records it, and exposes ok/warn(45d)/critical(7d)/expired on `/health` (`credentialsOk`). Tested. **Alert routing** (paging on that signal) and ADE/Google credential expiry are not done.
- [ ] Load, soak, failover and disaster-recovery tests.

## E. iSaveCloud integration
- [x] Canonical identity, plan and device records reused (no copies); FKs to `public.users` and `public.devices`.
- [x] Subscription enforcement at queue time **and** dispatch time; lapsed accounts keep read/export; per-plan device limits; free trial expiry (timezone-safe).
- [x] Recovery bridge: signed, replay-protected, de-duplicated events; Lost Mode becomes ACTIVE/STOPPED only when the device confirms, forward-only; evidence appended; device-owner verification and compliance follow provider readback; ownership re-checked on the receiving side.
- [x] Shared authorization parity: MDM now applies the platform's same-device restriction (lock/lost mode/restart/erase/play sound cannot target the device making the request; the web gateway forwards `x-current-device-id`) and its high-risk review (risk score >= 80 on `r7.device_trust` blocks HIGH/CRITICAL commands except DisableLostMode). Tested. Recovery-initiated Lost Mode also passes through the platform command policy first.
- [~] Dashboard: web page and gateway implemented, type-checked, and checked by hand in a browser against the live service (empty state, populated cards, enrollment dialog). The native mobile lock action now uses the MDM API proxy and tenant `DeviceLock` command; full native enrollment/management UI and automated UI coverage remain open. PCR-1 also requires migrating or disabling legacy automation/recovery/API lock paths before MDM is the sole authority.

## F. Release gates
- [x] Unit, integration and API-contract tests pass (`npm test` here; `apps/api` `mdm-bridge.integration.test.js`).
- [~] Real-device matrix: iOS BYOD, iOS supervised, Android work profile, Android fully managed. **Procedure and harness are ready** (`REAL_DEVICE_CERTIFICATION.md`, `npm run certify`); rehearsed only against a simulated API. **No real device has been run.**
- [x] No destructive action is enabled for unverified ownership or an unsupported enrollment type (tests).
- [~] Rollback, unenrollment and offboarding procedures written (`RUNBOOK.md`); not rehearsed.
- [ ] Security and privacy sign-off recorded.
