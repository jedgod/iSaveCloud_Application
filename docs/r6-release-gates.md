# R6 release gates — status after the completion pass (NOT CERTIFIED; production remains NO-GO)

Legend: **code** = implemented and tested on a disposable database with synthetic evidence; **owner** = needs you (credentials, approval, hardware);
**open** = not done.

| Gate (from the completion kit) | Status |
|---|---|
| Confirm repo schema and route mapping; no parallel auth | **code** — built on the live `requireAuth`, `devices`, step-up and R6 tables; the kit's duplicate SQL was not adopted |
| Google service-account OAuth, package, signing-cert SHA-256 | **code** for the mechanism (`R6_PLAY_INTEGRITY_SA_FILE`, `R6_ANDROID_CERT_DIGESTS`); **owner** to supply the real values via a secret manager |
| Android key-attestation chain validation + revocation/status checking | **code** (chain, challenge, hardware level, verified boot, app + signer, every cert checked against Google's status list); never run against real Google evidence or the live status list |
| Apple App Attest: chain, nonce, app id, key, counter | **code** on the server (attestation + assertions); never run against real Apple evidence; **owner** to supply the Apple root and app id |
| Bind App Attest assertions and Android signatures to real device-agent calls | **code** — the API client signs every `/device-agent/*` and `/mobile/location/*` call; unrun on a device |
| Shared limiter for enrollment and assertion endpoints; fail closed | **code** — PostgreSQL-backed (all replicas share it), Redis adapter provided; fails closed with 503; Redis adapter tested only with a fake client |
| Explicit external-path mapping; do not trust `X-Forwarded-*` | **code** — fixed `R6_EXTERNAL_PATH_PREFIX`, ambiguous paths refused, forwarding headers never read |
| Rehearse SQL on a disposable database; compare with the existing migration | **code** — all R6/R7 migrations apply and are exercised on a scratch database; **owner** to approve any production run |
| `gradlew assembleDebug` and real-device Lost Mode / command-pull tests | **open** — Kotlin compiles stand-alone; the full build needs the Android 36 platform; nothing has run on a phone |
| Compile iOS in Xcode; real iPhone enrollment, assertions, reinstall, unsupported-device tests | **open** — Swift module + bridge + JS written; no Xcode here, never compiled or run |
| Staff ownership-dispute workflow | **code** (API: list, review, resolve, conflict-of-interest, audit, command freeze); web page `/staff/device-disputes` (list by status, start review, resolve/reject with written reason; never transfers ownership). The page was type-checked, not exercised in a browser or against a staff login |
| Signed immutable audit checkpoints | **code** (software signing key, append-only table, consistent-rewrite detection); AWS KMS signer (`r7/kms.cjs`, `R7_CHECKPOINT_KMS_KEY_ID`; optional `@aws-sdk/client-kms`, not installed, tested with a fake client only) and a timer (`R7_CHECKPOINT_INTERVAL_MINUTES`); **open**: real KMS key/IAM, off-box immutable export, missed-checkpoint alerting |
| CI | `release-gates.yml` gains `android-build` (gradle assembleDebug) and `ios-sample-build` (XcodeGen sample, macOS) jobs; **never run on GitHub** |
| Local build scripts | `scripts/android-build.ps1`, `scripts/ios-build.sh` |
| Capacity tests, rollback rehearsal, independent review, physical-device tests | **open** |
| Separate approval before production migration, push to production, merge, deployment, restart | **owner** |

## Android Gradle attempt (this machine, 2026-11-23)
`gradlew assembleDebug` now gets through dependency resolution, codegen and manifest merging (android-36 is installed). It does **not** finish here:
1. `:expo-constants:createExpoConfig` failed because the root `expo-notifications` plugin cannot resolve `expo` (hoisting). Setting `NODE_PATH` to the app's `node_modules` gets past it; the workspace layout should be fixed properly.
2. `:expo-modules-core:buildCMakeDebug` then warned that object paths exceed Windows' 250-character limit under this deep OneDrive path, and the Gradle daemon disappeared.
No APK was produced, and the Kotlin device-control sources were not compiled by Gradle. Build from a short path (for example `C:\w\isave`) or on the CI job `android-build`, which has never run.

See `docs/r6-release-evidence.md` for the per-gate evidence matrix, the migration rehearsal command and the offline checkpoint-export verifier.
