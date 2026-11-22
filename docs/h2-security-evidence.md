# Phase H2 / H2.1 security and release evidence

Branch `security/isavecloud-release-hardening`. Phase H1 (`a51281d`) was pushed on request; **everything below (H2 and H2.1) is local, not pushed, not merged, not deployed.** No production system, database or service was touched. All database tests ran on disposable scratch databases. Verdict: **NO-GO** (see "Open blockers").

## Results (working tree at the final commit, existing `node_modules`, Windows)
| Check | Result |
|---|---|
| Complete API suite, scratch-database config | **21 suites, 363 tests, 363 passed, 0 failed, 0 skipped** |
| Root Jest (includes the new step-up fetch tests) | 3 suites, 23 tests passed |
| Web session and CSRF node tests | 9/9 passed |
| Web typecheck / mobile typecheck | pass / pass |
| Next.js 16 production build | pass (compiled in 62 s) |
| Secret scan over tracked active files | clean (after the scanner's own test fixture was fixed) |
| `npm audit --omit=dev` | 9 moderate, **1 high** (`js-yaml`, Jest-coverage and Expo build tooling only; not API/web runtime), 0 critical |
| Clean-install run | see the clean-install section below (reproduced and green) |
| GitHub Actions `release-gates.yml` | **not run** (nothing from H2 is pushed) |

The API number comes from one uninterrupted run of the whole suite after the last functional change (`64b3593`). Two later commits only changed a test fixture string (the scanner test) and added this document; the secret-scan test was re-run (3/3) and the scanner re-run (clean), the full API suite was not repeated for that fixture-only edit.

## What was closed
| Area | Fix | Evidence (tests) |
|---|---|---|
| MFA downgrade | `requireRecentAuthentication` requires a recent MFA/passkey verification when the account has MFA enabled; password alone no longer satisfies step-up. `/auth/reauthenticate` on an MFA account needs the authenticator code (`mfaCode`) and refreshes nothing without it. `/auth/mfa/disable` and recovery-code regeneration also need a current TOTP code. Previously a stolen session plus the password could disable MFA | `mfa.integration` (explicit downgrade tests), `route-step-up` |
| Push-MFA | Status polling needs the requester's secret (the login reuses its MFA challenge secret; before, knowing the challenge id was enough to collect the session); only the user's own enabled, non-revoked push device can approve (before, any value was accepted); a session cannot approve its own challenge; approvals cannot be claimed after expiry; one claim only | `advanced-auth.integration` (4 new tests, 20/20) |
| Backup legal hold | One shared check plus a SQL guard on every backup delete path (upgraded route, legacy route, service); row locked before the check and object storage is never touched for a held backup; 423 `LEGAL_HOLD`; refusal audited; releasing a hold needs step-up and is audited; setting a hold is audited. No retention/cleanup worker deleting backups exists in the repo (searched) | `v82` integration (4 tests), `legal-hold` unit |
| Secure files | Content-based type allowlist and declared-type agreement (415), real decoded size used for quota, atomic per-user quota under an advisory lock (3 concurrent uploads on a 1 GB plan: 1 accepted, 2 refused), stored bytes removed when the DB write fails, inert types inline / others `attachment` with `nosniff` and a sandbox CSP, content reads and deletes audited (delete and its audit entry are one transaction) | `v82` integration (5 tests), `file-type-check` unit |
| Police report | The report was reachable without step-up or attestation, the live generators lived in `recovery.js`, and an unauthenticated duplicate existed in `police-report.routes.js` (shadowed by mount order). Now all three live endpoints go through one gate: authenticated owner (404 otherwise), recent step-up, verified device ownership, explicit owner attestation within 24 h (hash of the statement recorded), access audited, `no-store`. The duplicate generator was removed. The folder-wide attachments query that returned other users' files was dropped. Web client now confirms, attests, then fetches the PDF | `v82` integration (7 tests) |
| Uploads | Ceiling 413 with safe body, chunked body capped, understated Content-Length rejected, aborted transfer leaves nothing and the server keeps serving, exact-cap boundary accepted and cap+1 refused, multipart oversize 413 and extra file 400 (multer errors mapped to safe codes), nothing stored on any refusal | `v82` integration (5 tests) |
| Step-up on the web | Retry logic extracted and tested: only an explicit step-up refusal on a same-origin `/api/*` call (not `/api/auth/*`) triggers the prompt; the original request is retried once; cancel sends nothing; wrong password at most 3 tries and the destructive request is never replayed; MFA code asked when the server says so; concurrent refusals share one prompt | `__tests__/step-up-fetch.test.ts` (14) |
| Step-up on mobile | Retries only on `STEP_UP_REQUIRED` / `MFA_STEP_UP_REQUIRED` (it used to retry any 403); the modal collects the authenticator code; disabling MFA sends the code | typecheck only; no device test |
| RevenueCat credentials | Moved out of the tracked example file (never committed or pushed); scanner added and run in CI | scanner clean. **Rotation is still the owner's action** |

## Answers to the two security checks
1. **Step-up must reflect the account's real policy.** Enforced server-side: the guard reads the account's MFA state, the client cannot choose a weaker path, and password-only reauthentication is refused for MFA accounts. A retry is only issued after an explicit refusal, the refused request never ran, and the server re-checks the refreshed state on the retry. **Not covered:** TOTP code replay inside its validity window (the library check does not record used codes), and no per-user lockout on repeated wrong reauthentication codes beyond the existing IP rate limit.
2. **RevenueCat.** The exposed keys must be revoked in RevenueCat and replaced; the new webhook secret must then be verified end to end (a signed test event accepted, an unsigned one refused) and logs/test output checked. None of that can be done from this repository and none was done.

## Open blockers (NO-GO until each is closed or accepted by the owner)
1. **RevenueCat key rotation and webhook verification** (owner action).
2. **GitHub Actions run** of the release workflow (needs a push, which was not authorized). Clean-install reproducibility is now demonstrated (below).
3. **Independent verification** of this work; the same person wrote the code and the tests.
4. **Immutable audit evidence** is not met: attestations and legal-hold events go to the existing `device_audit_logs` table, which is append-only by convention, not by the database. A trigger or write-once store needs a migration, which was not authorized.
5. **Production schema drift** (fingerprint still not provided), Redis certification, capacity and RTO/RPO: unchanged from the v8.3 evidence.
6. Remaining dependency finding (`js-yaml` high, build tooling) and the CI audit gate that will fail on it until it is updated or excepted.
7. Not done in this pass: Expo web HttpOnly-cookie session flow; a real-browser test of the step-up dialog, CSRF and cookie attributes (the logic is tested without a browser); wiring `risk-step-up.js` to routes beyond the existing guards; TOTP replay protection; malware scanning (files stay `scanned=false`); mobile device tests; the web `middleware` to `proxy` migration warning from Next 16.
8. Behavior changes that need client and support attention: MFA users are asked for a code on destructive actions; `disable MFA` needs a code (mobile screen reuses the recovery-code field); police reports need an attestation step; some user-visible 5xx messages are now generic.

## Commits (all local after `a51281d`)
`f0b16f3` (H2: step-up on routes, scanner, share credentials) · `baf10b6` (MFA) · `5a963b0` (legal hold, push-MFA, secure files) · `64b3593` (police report, uploads, step-up fetch) · scanner test fixture fix.


## Clean-install regression (fresh detached git worktree, commit `be25968`)
`npm ci --no-audit --no-fund` from the committed lockfile: exit 0, 1,712 packages, about 62 minutes, worktree unmodified by the install; `prisma generate` ok. Then, in that tree (with a copy of the git-ignored `apps/api/.env.test`):

| Check | Result |
|---|---|
| Complete API suite, scratch-database config | **22 suites, 377 tests, 377 passed, 0 failed, 0 skipped** |
| Root Jest | 3 suites, 23 tests passed |
| Web session and CSRF node tests | 9/9 |
| Web typecheck, mobile typecheck | pass, pass |
| Secret scan | clean |
| Next.js 16 production build | pass (compiled in 83 s) |
| `npm audit --omit=dev` | 9 moderate, 1 high (`js-yaml`, build/test tooling), 0 critical (unchanged) |

This is a single run of the whole suite on a clean install after the last code change. Windows host, one run: it does not show the suite is free of flakiness, and the Redis-dependent tests of the v8.3 branch are not part of this branch.

## H2.2 first increment: RevenueCat webhook (commit `be25968`)
Full detail and the owner's rotation steps are in `docs/revenuecat-webhook-runbook.md`.
- **Finding:** the live handler verified only the `Authorization` header. Enabling HMAC signing in the RevenueCat dashboard had no effect on the backend, and the Next.js proxy would drop the signature header if the webhook were routed through the web host.
- **Fix:** HMAC-SHA256 verification over the raw body (`t=<timestamp>,v1=<hex>`, constant time, 5 minute window, rotation overlap) that is required in production and fails closed (503) when required but unconfigured; sandbox/production isolation (the other environment is acknowledged and ignored); the readiness check now names the variables the server actually reads.
- **Evidence:** `revenuecat-webhook-hmac.test.js` plus the existing billing and operations suites (135 passed in total); an end-to-end run of the real app in production mode against `scripts/revenuecat-webhook-selftest.cjs`: valid request accepted; missing Authorization, missing signature, wrong secret, stale timestamp and altered body all 401; wrong-environment event acknowledged and ignored; production without a signing secret answers 503.
- **Not done / owner actions:** rotate the exposed credentials in RevenueCat and set the new values in the server's secret store; change the Webhook URL from the site root to the real receiver on the API host (`/api/billing/revenuecat/webhook`, after confirming the proxy mapping); run the self-test against the deployed endpoint; confirm a real signed delivery from RevenueCat verifies (the format follows RevenueCat's documentation but was not checked against a live delivery).

## Not started from the H2.2 list
TOTP replay protection and per-user step-up lockout; the Expo web HttpOnly-cookie flow; malware scanning and device tests; a real-browser test of the step-up dialog; the additive audit-immutability migration (to be prepared, not applied); GitHub Actions run (needs an authorized push); Redis, capacity, rollback and production-schema certification.
