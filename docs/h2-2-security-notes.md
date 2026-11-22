# Phase H2.2 implementation notes

Branch `security/isavecloud-release-hardening`. Everything here is local and unpushed; nothing was deployed, migrated in production, or restarted. Verdict is still **NO-GO**; see `docs/h2-security-evidence.md` for the result tables.

## 1. Single-use TOTP codes and step-up lockout (`apps/api/src/lib/totp-guard.js`)
- A code that verifies is recorded as a hash (`user_totp_used_codes`) with an atomic `INSERT ... ON CONFLICT DO NOTHING`; a second use inside the validity window is refused. Applies to login challenges, step-up (`/auth/reauthenticate`), MFA disable and recovery-code regeneration.
- Five wrong codes within 15 minutes lock that user's step-up for 15 minutes (`429 STEP_UP_LOCKED`, `Retry-After`), independent of source IP; a locked user is refused even with a correct code. Tunables: `STEP_UP_MAX_FAILURES`, `STEP_UP_FAILURE_WINDOW_SECONDS`, `STEP_UP_LOCKOUT_SECONDS`.
- Fails closed: a database or decryption error is a refusal.
- Tables are created lazily and by the additive migration `apps/api/db/migrations/20261121_totp_replay_and_step_up_lockout.sql` (not applied anywhere).
- Known limit: the lockout is per user, so someone who knows a victim's password can lock the victim out of step-up for 15 minutes (a denial of service on sensitive actions only, not on sign-in). Recovery codes already had atomic single use.

## 2. Risk-based step-up on routes (`apps/api/src/security/session-risk.js`)
Wired to: `DELETE /account`, `GET /account/export`, `DELETE /account/sessions`, `POST /account/deletion/request`, `DELETE /account/location-history`. Previously the first (permanent account deletion) needed only the typed word `DELETE`.
- Always requires a recent step-up that follows the account policy (MFA accounts need MFA, not just a password).
- A changed IP or user agent versus the session origin, or a session older than 12 h, demands a fresh proof (60 s, `RISK_STRICT_STEP_UP_SECONDS`) instead of the normal 5 minute window. A session flagged for refresh-token reuse is denied.
- Authorization is audited (`SENSITIVE_ACTION_AUTHORIZED`); if the audit write or the risk lookup fails the action does not run (503).
- Limits: the IP/user-agent signals are crude (mobile networks change IPs often, which only costs a fresh prompt). No geo-velocity or device reputation. `risk-step-up.js` is generic; other routes can adopt it by registering an action name.

## 3. Expo web HttpOnly-cookie session (`apps/api/src/middleware/cookie-session.js`, `apps/mobile/iSaveCloudApp/src/security/webSessionMode.ts`)
- Opt-in per request with `X-Session-Mode: cookie` (the browser build sets it; native apps and the Next BFF are unchanged). In that mode the refresh token never appears in a response body; it is set as an `HttpOnly; SameSite=Strict; Path=/api` cookie (`Secure` and `__Secure-` prefix in production or with `WEB_SESSION_COOKIE_SECURE=true`).
- Refresh reads only the cookie (body credentials are ignored). Rotation replaces the cookie; replaying a rotated-out cookie revokes the session family (existing behavior) and clears the cookie.
- CSRF: every cookie-mode request needs an allowed `Origin` and the custom header; logout (`POST /auth/web/logout`) also needs `X-CSRF-Token`, an HMAC bound to the session id (returned in login/refresh responses, held in memory only). All other calls use the in-memory Bearer access token, which a forged cross-site request cannot attach.
- Deployment constraint: `SameSite=Strict` means the Expo web app and the API must be the same *site* (for example `app.example.com` and `api.example.com`). A different site needs `WEB_SESSION_COOKIE_SAMESITE=none` (then `Secure` is forced) and is weaker; prefer same-site. `CORS_ALLOWED_ORIGINS` must list the exact web origin.
- Not covered: a refresh request is accepted without the CSRF token (it is needed to restore a session after a reload); it is protected by SameSite, the Origin check and the custom header, and a forged refresh returns nothing readable to the attacker.
- Verified by `test/cookie-session.integration.test.js` (14 tests, real API and database) and `__tests__/web-session-mode.test.ts` (9). **Not verified in a real Expo web browser session**: the Next.js browser test below covers the Next web app, not Expo web.

## 4. Malware scanning (`apps/api/src/lib/malware-scan.js`)
- ClamAV (clamd INSTREAM) before anything is stored on `secure-files/upload`: infected gives 422 `MALWARE_DETECTED` (audited, nothing stored, signature name never returned); scanner unreachable, timeout or unrecognized reply gives 503 `SCAN_UNAVAILABLE`; clean gives `scanned=true` with a completed-scan activity.
- `MALWARE_SCAN_MODE=clamd` (default in production) or `off` (default elsewhere; files stay `scanned=false`). `CLAMAV_HOST`, `CLAMAV_PORT`, `MALWARE_SCAN_TIMEOUT_MS`. Deploying production therefore needs a reachable clamd or an explicit `off` decision.
- Verified with a protocol-level fake clamd (11 unit tests and 3 route tests) **and a real ClamAV container** (`clamav/clamav`): clean text reported clean, the EICAR test string reported `Eicar-Test-Signature`, a 5 MB buffer reported clean.
- Not covered: only secure-file uploads are scanned. Registration uploads, ownership documents and OCR uploads are not wired; previously stored files remain `scanned=false`; clamd StreamMaxLength (default 25 MB) caps what can be scanned.
- **Real-device mobile security tests were not run**: no device or emulator was used. Only typechecks and unit tests cover the mobile changes.

## 5. Real-browser test of the step-up dialog (`scripts/e2e/step-up-browser.e2e.cjs`)
Chrome (puppeteer-core, not a repo dependency) against the Next 16 production build and the real API on a scratch database: 26/26 checks passed in the final run. Covered: UI login; session cookies HttpOnly, SameSite=Lax, Secure and unreadable from page JavaScript; nothing in local/session storage; the dialog on a refused destructive call; no replay before confirmation; a wrong password keeps the dialog open and replays nothing; the right password retries exactly once; cancel retries nothing and makes no reauthentication call; two concurrent refusals share one dialog; a cross-origin forged POST carrying the victim's cookies gets 403 from the web tier and changes nothing while the same request from the real origin passes; MFA account: password alone leads to the authenticator field, a wrong code is refused, a right code completes, a reused code is refused.
- **Finding, not fixed:** the Next.js web login page has no MFA challenge step, so an MFA-enabled account cannot sign in on the Next web app (the MFA scenario seeded a session cookie directly). This needs a product decision and UI work.
- One run on one machine with Chrome only (no Firefox or Safari). An earlier run of the same script hit a Chrome "Target closed" error and was repeated; the final run was clean.

## 6. Audit immutability migration (prepared, not applied)
`apps/api/db/prepared-migrations/20261122_audit_log_immutability.sql` (and `.rollback.sql`): triggers block UPDATE, DELETE and TRUNCATE (including `TRUNCATE devices CASCADE`) on `device_audit_logs`; the only allowed UPDATE is the foreign key `ON DELETE SET NULL` of `deviceId`/`commandId`, so deleting a device keeps working. Additive and idempotent; exercised on a disposable database (7 tests including rollback and re-apply). It is kept out of `db/migrations/` so no suite or deploy script applies it by accident. It needs rehearsal on a production copy, an approval and a maintenance window. A table owner or superuser can still disable the trigger; a role `REVOKE` and an external write-once log sink are the next layers. Other audit tables (`device_security_events`, file activity logs) are not covered.

## 7. Regression and certification status (main checkout, existing node_modules, one run, Windows)
| Check | Result |
|---|---|
| Complete API suite, scratch database | 26 suites, 431 tests, 431 passed |
| Root Jest | 4 suites, 32 tests passed |
| Web session/CSRF node tests, secret scan, mobile typecheck | pass, clean, pass |
| Real-browser step-up test | 26/26 |
| Real ClamAV (EICAR) | detected; clean files clean |
| v8.3 Redis tests (disposable Redis 7 container: shared rate limit, 3 instances, Redis-down behavior) | 20/20 passed (v8.3 worktree, local branch) |
Not done: clean-install repeat after these commits, Next production build and web typecheck re-run, GitHub Actions (needs an authorized push), capacity/load tests, rollback rehearsal, production schema certification (fingerprint still not provided), real-device mobile tests, independent review. Verdict stays NO-GO.
