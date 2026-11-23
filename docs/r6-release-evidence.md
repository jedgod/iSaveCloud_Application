# R6 evidence and approval matrix

Release remains **NO-GO** until every required row has reviewed evidence and a recorded approval. Code cannot substitute for real trust anchors, signing credentials, devices or an independent reviewer. "Evidence" below is what exists today; blank means none.

| Gate | Evidence required | Evidence that exists today | State |
|---|---|---|---|
| Android full APK | clean `assembleDebug`, signed artifact digest, emulator + physical-device logs | Kotlin compiles stand-alone; Gradle gets through codegen/manifests but fails on this machine (Windows path length, daemon crash; see `r6-release-gates.md`) | OPEN |
| iOS app | Xcode scheme build, Apple entitlements, physical iPhone App Attest tests | Swift module + XcodeGen sample host source; never compiled | OPEN |
| Platform verification | official Google/Apple trust config; valid/invalid/revoked/freshness tests | Verifiers + synthetic-evidence tests; no real evidence or roots | OPEN |
| Agent signatures | canonical route mapping, replay/nonce, cross-user, compromised-device tests | v84/v86 integration tests (synthetic keys) | PARTIAL |
| Staff disputes | RBAC, step-up, CSRF, independent reviewer, audit, no ownership transfer | API + page; conflict-of-interest, audit and "no transfer" (explicit 400) tested; browser/login not tested | PARTIAL |
| KMS | managed key, least privilege, sign/verify, schedule, alerts, rotation | `r7/kms.cjs` + timer + offline export verifier, fake-client tests only | OPEN |
| Migration | fingerprint, drift report, disposable rehearsal, rollback rehearsal, approved order | `scripts/rehearse-r6-migrations.js`: 4 migrations applied twice on a scratch DB, objects verified (idempotent). No production fingerprint, no rollback rehearsal | PARTIAL |
| CI | clean `npm ci`, API/web/mobile, Android/iOS builds, secret scan, audit, signed artifact | `release-gates.yml` jobs; never run on GitHub | OPEN |
| Operations | Redis, capacity, RTO/RPO, monitoring, playbooks | none | OPEN |
| Independent security review | third-party findings, remediation, re-test | none | OPEN |

## How to produce the migration evidence
```
cd apps/api
# TEST_DATABASE_URL must point at a local, disposable PostgreSQL server; the script creates and drops its own database.
R6_DISPOSABLE_DB_CONFIRMED=YES npm run rehearse:r6-migrations
```
Output is a JSON report (files, two passes, objects present). Keep it with the approval record.

## Verifying exported audit checkpoints without the database
`GET /api/r7/audit/checkpoints/export` -> save the JSON in write-once storage -> `npm run verify:checkpoint-export -- export.json`.
It checks the key fingerprint, every signature and that counts never go backwards. It cannot tell whether the live chain still matches; use `/audit/checkpoints/verify` for that.
