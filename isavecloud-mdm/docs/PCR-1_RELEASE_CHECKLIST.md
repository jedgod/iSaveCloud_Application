# PCR-1 — MDM Production Certification and Reliability Release

**Milestone:** MDM command pathway implementation complete; full single-authority cutover and production certification pending  
**Assessment date:** 2026-12-03  
**Release progress:** **0/10 certification gates closed**  
**Production decision:** **NO-GO** until all applicable gates have current, reviewable evidence and approvals.

PCR-1 validates the existing tenant MDM command pathway and completes its cutover as the sole device-lock authority. The Protection Center, native mobile, interactive legacy lock route, and Recovery Center lock/Lost Mode requests now submit to MDM. Direct R7 and older secure-command lock queues are blocked, and unsigned legacy status endpoints cannot mark commands successful. Automation lock execution is deliberately paused until it can submit a signed, single-use delegated authorization to MDM; gate 2 therefore remains open. Do not claim complete cutover until that ingress is implemented or formally retired and current authorization tests pass.

## Gate checklist

| # | Gate | Status | Required closure evidence | Suggested owner |
|---|---|---|---|---|
| 1 | MDM service and integration tests pass | **PENDING** | Current run of the MDM unit/integration suite, including Android, Apple, DB, queue, and security suites; archive the full CI/job output and commit SHA. | MDM engineering |
| 2 | Tenant isolation, authorization, and lock-path cutover pass | **PENDING** | Interactive Protection Center, native mobile, legacy lock, and Recovery Center ingress now submit to MDM; legacy R7/secure-command dispatch is blocked. Automation lock is paused pending a signed delegated MDM authorization path. Verify tenant isolation, expired/revoked sessions, staff roles, replay, and every ingress. | API + security |
| 3 | PostgreSQL concurrency and migration checks pass | **PENDING** | Apply the reviewed migration set to a disposable PostgreSQL database; run concurrency cases for leases, approvals, lifecycle transitions, audit writes, and duplicate provider events; include migration status and database version. | Database + MDM engineering |
| 4 | Command idempotency and replay checks pass | **PENDING** | Repeated idempotency key returns one command; conflicting payload is refused; simultaneous lock submissions do not create unintended duplicate execution; expired/replayed device/provider results cannot mark a command successful. | MDM engineering |
| 5 | Android physical-device lock certification passes | **PENDING** | Signed build and release digest; company-owned Android Device Owner enrollment; real Android Management API lock dispatch; provider/device result; reconnect/reconciliation evidence; failed and offline cases. | Android platform owner |
| 6 | Apple supervised-device lock certification passes | **PENDING** | Supervised company-owned iPhone/iPad; validated APNs MDM certificate, topic, identity, check-in, `DeviceLock` delivery and device response; failure and reconnect evidence. | Apple platform owner |
| 7 | Provider credentials and production endpoints are validated | **PENDING** | Staging/production-equivalent Android Enterprise, authenticated Pub/Sub, Apple APNs and identity CA; secret-manager resolution and expiry checks; HTTPS callback reachability; credential rotation/renewal runbook. No secret values in the report. | Platform operations |
| 8 | Audit integrity and evidence verification pass | **PENDING** | Each action links tenant, requester, device, authorization decision, correlation/command ID, dispatch, and terminal outcome; verify append-only/tamper-evident behavior and ordinary tenant admins cannot alter history. | Security + MDM engineering |
| 9 | Failure recovery and offline reconciliation pass | **PENDING** | Network loss, APNs/provider outage, device offline, retries/dead-letter, expiry, duplicate notifications, provider recovery, and device reconnect scenarios produce correct terminal state; queued/sent is never shown as completed. | Reliability engineering |
| 10 | Release evidence and certification report approved | **PENDING** | All required evidence links attached; skipped/incomplete tests resolved; independent security and privacy approvals recorded; release owner signs the final PCR-1 report. | Release owner |

## December 3 single-authority cutover work

- The Nest lock endpoint is registered behind JWT and resolves the legacy device to an enrolled MDM device before submitting `DeviceLock`.
- Nest and Express recovery Lost Mode activation/stop requests submit `EnableLostMode` / `DisableLostMode` to MDM. Legacy device-agent Lost Mode status routes are retired; the MDM signed result bridge remains the source for recovery state.
- Express `/devices/:deviceId/lock` submits `DeviceLock`; `/devices/:deviceId/commands`, secure-command lock ingress, secure freeze, R7 lock enqueue/delivery/result, and unsigned command/lock status endpoints are blocked or retired.
- R7 attestation, trust, and risk services remain available. The R7 queue no longer owns lock or Lost Mode execution.
- Personal automation `REQUEST_DEVICE_LOCK` no longer has a worker handler and is shown as temporarily unavailable. Its approved automation grant is not silently converted into an MDM identity.
- These are source-level changes only. API and MDM integration tests, tenant authorization, concurrency/replay, and real-device certification remain unrun for PCR-1.

## Existing evidence sources

- [`RELEASE_CERTIFICATION.md`](RELEASE_CERTIFICATION.md) records the previous MDM test run and open production gates. Historical results do not close PCR-1 until rerun against the current revision.
- [`REAL_DEVICE_CERTIFICATION.md`](REAL_DEVICE_CERTIFICATION.md) documents the physical-device procedure and safety constraints. It has not been run on real devices as of this assessment.
- [`PRODUCTION_CLOSURE.md`](PRODUCTION_CLOSURE.md) tracks provider provisioning, security/privacy, and operational closure items.
- Relevant automated suites: `test/integration/security.e2e.spec.ts`, `test/integration/db.spec.ts`, `test/integration/android.e2e.spec.ts`, `test/integration/apple.e2e.spec.ts`, `test/integration/queue.spec.ts`, `test/integration/expiry.spec.ts`, and `test/unit/certification.spec.ts`.

## Execution and evidence handling

1. Use dedicated staging tenants, disposable databases, and test devices. Keep production hosts in `CERT_FORBIDDEN_HOSTS` for the real-device harness.
2. Record repository commit SHA, environment identifier, operator, test date/time, device model/OS/enrollment class, and command/correlation IDs for each run.
3. Attach redacted logs, signed certification output, provider operation/result, and screenshots or device observations where requested. Never include access tokens, APNs private keys, certificate private keys, enrollment links, QR codes, push tokens, or unlock tokens.
4. Mark a gate **PASS** only after its required evidence is attached and reviewed. A typecheck, simulated device, provider API acceptance, queued command, or APNs push acceptance alone is not physical execution evidence.
5. Record **FAIL**, **BLOCKED**, or **NOT RUN** honestly. Any change to authorization, dispatch, result handling, database lifecycle, or platform protocol requires rerunning affected gates.

## Release decision rule

PCR-1 remains **NO-GO** while any required gate is pending, failed, blocked, or lacks approved evidence. Promotion requires all ten gates closed, an approved [`PCR-1_CERTIFICATION_REPORT.md`](PCR-1_CERTIFICATION_REPORT.md), and the normal release approval.
