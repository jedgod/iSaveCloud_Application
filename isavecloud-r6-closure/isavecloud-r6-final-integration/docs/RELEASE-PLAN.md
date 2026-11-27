# R6 completion gates — integration reference, NOT production certified

## 0. Authority and scope
The actual live backend is apps/api (Express, raw pg), not the old NestJS/Prisma prototype. These files are adapters, not a replacement for existing auth, ownership, device commands, or migration tooling. Nothing in this kit authorizes production migration, deployment, push or restart.

## 1. Mobile builds
Android: on Windows from repo root run `powershell -ExecutionPolicy Bypass -File scripts/android-build.ps1` after merging reviewed build script. On device, test security scan, command pull, stop Lost Mode, background execution, denied permissions, app reinstall, offline/reconnect, and command replay. Do not assume OS allows arbitrary remote locking or anti-uninstall features.
iOS: this package contains a **minimal compilable XcodeGen SwiftUI sample**, not a finished iSaveCloud iOS app. On macOS, install Xcode and XcodeGen and run `bash scripts/ios-build.sh`. Replace example bundle ID, provision App Attest entitlement for the actual Apple team and integrate the existing login/device UX. App Attest requires real supported Apple devices for end-to-end tests.

## 2. Trust anchors and credentials
Never bundle production credentials or private keys. Google Play Integrity: configure official Play Developer API credentials via workload identity or managed secrets, expected package name, release certificate SHA-256 digest, and authorized version codes. Fetch trusted platform keys/certificates from official provider mechanisms, pin identity/algorithm policy, and implement revocation checks with fail-closed network timeouts and caching. Apple: validate App Attest chain against the official Apple App Attest root; verify app identifier/team ID, environment, nonce, key binding, and monotonically increasing assertion counters. Neither platform verifier is supplied as production-certified code in this kit. Missing anchors => deny enrollment, never bypass.

## 3. Database rehearsal (NO PRODUCTION APPLY)
First compare 20261123_r6_device_attestation.sql and the later R6 security migration with this additional migration; ensure no conflicting tables or migration numbering. On disposable PostgreSQL run all migrations in exactly the deployment order; verify foreign keys, idempotence, data preservation, concurrent enrollment, rollback and restore from backup. This migration references `device_ownership_disputes` only in API code; its actual columns/types must be verified before enabling the staff UI. Never run this script on production without separate approval.

## 4. Disputes staff UI
Mount createDisputesRouter behind real server-side staff RBAC and fresh MFA step-up. Map the route through the Next.js authenticated proxy; use existing CSRF token header and anti-CSRF validation. Avoid showing private identity evidence in list view. Review/resolve actions only append to the dispute action log; they DO NOT change ownership. Build a separate two-person ownership transfer approval policy with immutable audit before enabling final transfer.

## 5. KMS checkpoints
The checkpoint service requires an existing authoritative, gap-free, append-only `r6_audit_chain(scope,seq,event_hash)` relation. Do not invent that relation on production. Inject a managed asymmetric KMS key and separate verify permission. Run a scheduled job every 15 minutes using the live task scheduler; select a *closed* sequence range, call createCheckpoint, independently verify signatures, and replicate checkpoint manifests to immutable storage with retention/legal hold. Do not log signing payloads containing personal data. Keep key ID/version with each checkpoint. Alert on gaps, verification failures, unavailable KMS, and missed checkpoints. The supplied rootHash is a deterministic SHA-256 digest of ordered events, not a Merkle root.

## 6. CI, security and signoff
GitHub Actions example requires adapting root lockfile/workspaces and app path. Add secret scan, clean npm ci, full API+legacy suite, migration test on disposable Postgres, mobile TypeScript, Android build, iOS build on macOS, static security analysis, dependency audit and signed build provenance. Physical Android/iPhone tests and independent review remain manual release gates. No secrets or production data in CI.

## 7. Remaining explicit gaps
- Real iOS enrollment networking, authenticated session binding, secure key ID persistence, server challenge protocol and signed agent API integration
- Complete platform attestation verifiers and revocation checking
- Actual live schema and existing migration reconciliation
- Staff role authorization and CSRF middleware integration
- Real managed KMS provisioning and scheduling
- Android complete APK build and physical-device certification
- Production fingerprint, rollback rehearsal, independent review

**Verdict: NO-GO until all gates are evidenced.**
