# iSaveCloud R6 closure addendum

This is an **integration kit**, not a deployed/certified system. Review alongside `isavecloud-r6-final-integration.zip` and actual `apps/api` code. No live repository is available in this environment.

## Critical integration blockers
- Existing `r6_audit_chain` is assumed by checkpoint code; verify existence, sequencing, immutability and retention. Never create a parallel ledger and call it authoritative.
- R6 attestation adapters must verify real Apple App Attest and Android Play Integrity evidence; no placeholder success paths.
- Staff auth, step-up, CSRF, ownership and auditing must use existing app middleware. Do not expose staff endpoints before verified wiring.
- Do not apply either production migration without production schema fingerprint, migration reconciliation and explicit authorization.
- iOS requires Apple Developer Team, entitlements, real device, Xcode/macOS, application identifier, App Attest server verifier and full enrollment/agent integration.
- Hardware identifiers cannot be universally obtained from iOS/Android. Never use them as sole ownership proof.

## Suggested order
1. Review the prior package and live route/database contracts. Compare two pending R6 migrations and eliminate duplicate definitions.
2. Verify trusted platform roots from official Google/Apple mechanisms and configure package name, signing digest, Apple Team/Bundle ID, and Play API credentials in secret management; never embed private credentials.
3. Rehearse migrations on disposable PostgreSQL; run migration drift and rollback plan.
4. Integrate staff router behind real RBAC, fresh MFA step-up and CSRF; run browser tests.
5. Provision asymmetric KMS signing key, least-privilege signer role, and a verifier role; test signing and verification; schedule checkpoint job.
6. Run Android `gradlew assembleDebug` on clean install and physical-device tests. Run iOS Xcode build and App Attest on a supported iPhone.
7. Run clean `npm ci`, CI workflows, threat-model review, red-team testing, RTO/RPO and rollback rehearsals.
8. Seek explicit production approval only after evidence is reviewed.

## Files
- `apps/api/src/r6/checkpoint-job.mjs`: one-shot KMS checkpoint runner with strict configuration and gap detection.
- `apps/api/src/r6/verify-checkpoints.mjs`: independent KMS verification helper.
- `apps/api/src/r6/dispute-policy.mjs`: strict dispute state-machine helpers.
- `apps/api/src/r6/dispute-policy.test.mjs`: runnable Node unit tests.
- `scripts/rehearse-r6-migrations.ps1`: disposable database migration rehearsal guard.
- `.github/workflows/r6-closure-gates.yml`: test/build skeleton with no deploy.
- `docs/RELEASE-EVIDENCE.md`: evidence matrix and signoff requirements.

**No push, merge, production migration, deployment, or restart authorized.**
