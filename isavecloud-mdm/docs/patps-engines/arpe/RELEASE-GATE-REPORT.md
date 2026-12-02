# ARPE release gate report

**Decision: do not merge into `main` yet.** The feature branch's local PostgreSQL and MDM integration gates pass (final recheck 2026-12-02). Independent review, CI/security/build evidence and real Android Enterprise certification remain open.

| # | Required gate | Status | Evidence / remaining work |
|---:|---|---|---|
| 1 | Corrected ARPE implementation reviewed | Implemented; independent review open | Event ledger and pre-commit fencing are self-reviewed. Obtain independent code-owner review. |
| 2 | Android MDM integration verified | Pass, automated | Android E2E: 21/21, with a fake Android Management API. |
| 3 | PostgreSQL concurrent lease acquisition | Pass | Parallel first claims produce one lease owner. |
| 4 | Duplicate lease acquisition prevented | Pass | `INSERT ... ON CONFLICT DO NOTHING` plus row lock; duplicate Pub/Sub test passes. |
| 5 | Lease expiry and renewal | Pass | Renewal, expiry recovery and reclaim tests pass. |
| 6 | Device ownership and enterprise binding enforced | Pass, automated | Full MDM suite covers owner-only binding and company/BYOD safeguards. |
| 7 | Replay and unauthorized requests rejected | Pass, automated | Full MDM suite covers duplicate event, invalid push credentials and user-token rejection. |
| 8 | Enrollment and policy certification | Partial | Simulated-provider tests pass; real Google Enterprise and physical-device certification remain required. |
| 9 | Existing device-management regression tests | Pass, local | 111/111 tests across 6 integration suites. |
| 10 | CI, security and build pipelines | Partial | Local typecheck and Prisma validation pass. Branch CI, security scanning and release-build evidence remain open. |
| 11 | Documentation and rollback procedure | Documented | This evidence set records migration and tests. Migration is additive; app rollback leaves new columns in place. Deployment rollback rehearsal remains open. |

## Merge conditions

Keep `main` unchanged until the open review, CI/security/build and real-provider/device gates are completed and accepted. Local integration success is necessary evidence, not production certification.
