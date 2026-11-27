# iSaveCloud R6 — final integration gaps kit

Source code and scaffolding for the outstanding device build, staff disputes, KMS checkpoint, migration and CI work. **Not a complete, deployed or certified production implementation.**

Contents:
- `apps/ios/`: minimal XcodeGen SwiftUI target and App Attest native helper; requires macOS/Xcode, actual team signing, backend protocol integration.
- `apps/api/src/r6/`: staff-only disputes router, deterministic checkpoint digest and AWS KMS adapter.
- `apps/api/db/migrations/`: additive SQL for checkpoint and dispute-action records.
- `apps/web/app/staff/device-disputes/`: initial staff dispute list and action UI; CSRF and RBAC wiring required.
- `scripts/`: Android and iOS build commands.
- `.github/workflows/`: isolated CI example, not run.
- `docs/RELEASE-PLAN.md`: exact prerequisites, validation and approval gates.

This package does not contain trust anchors, real credentials, verified mobile app enrollment, or a production schema fingerprint. Do not copy over existing files without reconciling imports, schema, route naming and lockfiles.
