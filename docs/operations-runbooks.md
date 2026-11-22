# Operations runbooks (draft, needs owner review)

Written from the repository as it is; nothing here was exercised against production. Commands assume the API runs under PM2 (`ecosystem.config.cjs`) with a PostgreSQL database. Adapt to the real deployment, then delete this notice.

## 1. Incident response (security or availability)
1. **Declare and record**: time, reporter, what was seen. One person leads, one person writes the timeline.
2. **Contain before diagnosing**
   - Suspected credential leak: rotate that credential first (section 2).
   - Suspected account takeover: revoke the user's sessions (`DELETE /api/account/sessions` as the user, or revoke `auth_sessions` rows for the user in the database) and require a fresh sign-in.
   - Suspected abuse of a destructive command (wipe/freeze): check `device_audit_logs` for the device, pause the command queue for that device.
   - Malware-scan failures: uploads return 503 by design; do not switch `MALWARE_SCAN_MODE` to `off` as a workaround without owner approval.
3. **Preserve evidence**: copy API logs (`pm2 logs isavecloud-api --nostream --lines 5000`), the relevant `device_audit_logs` rows and request ids (every 5xx response carries a `requestId`; the full error is only in the server log).
4. **Recover**: redeploy the previous known-good release (application rollback); schema rollback only with the documented rollback files (for example `db/prepared-migrations/20261122_audit_log_immutability.rollback.sql`).
5. **After**: written post-incident review within 5 working days, with owners and dates for each fix. Notify affected users and regulators where law requires it (counsel decides, see `LEGAL_REVIEW_REQUIRED.md`).

## 2. Secret and key rotation
| Secret | Where used | Rotation effect |
|---|---|---|
| `JWT_SECRET` | access tokens | all access tokens invalid at once; users re-authenticate with their refresh token |
| `REFRESH_TOKEN_PEPPER` | refresh token hashes | **all refresh tokens invalid; everyone signs in again**. Schedule it |
| MFA encryption key (see `lib/mfa-crypto.js`) | stored TOTP secrets | re-encrypt secrets before switching, or MFA users are locked out |
| RevenueCat API key, webhook Authorization, HMAC secret | billing | follow `docs/revenuecat-webhook-runbook.md`; rotate at RevenueCat first, then here, then run `scripts/revenuecat-webhook-selftest.cjs` |
| Database password | pool | create the new role password, update the environment, restart one instance, verify `/health/ready`, then revoke the old one |
Rules: never paste a secret into chat, tickets or a committed file; `node scripts/check-no-secrets.cjs` must stay clean; record who rotated what and when.

## 3. Backup and restore
- Take a logical backup (`pg_dump -Fc`) before any migration; store it encrypted and off the database host.
- **Restore rehearsal (quarterly, on a disposable server, never on production)**: restore the latest backup into an empty database, run `node scripts/smoke-runtime.mjs` against an API pointed at it, record elapsed time (that is your measured RTO) and the age of the backup used (your RPO).
- Uploaded files live in `apps/api/storage` (git-ignored) or the object storage configured in `services/backup-object-storage.js`; back them up with the same schedule as the database, otherwise restored rows point at missing files.

## 4. Migration procedure
1. Rehearse on a restored copy of production; record duration and locks.
2. Confirm an additive, idempotent migration and that its rollback file exists.
3. Maintenance window, fresh backup, apply, run smoke checks, watch error rate for 30 minutes.
4. The audit-immutability migration additionally needs approval because it blocks `UPDATE`/`DELETE`/`TRUNCATE` on `device_audit_logs`.

## 5. Support: user locked out of MFA
Support staff must not disable MFA on request alone. Minimum: identity proof agreed with the owner (not just email), a second staff member's approval, an audit entry, and the user told on all registered channels. Recovery codes are the primary path; admin reset is the exception.

## 6. Capacity note
Sign-in is CPU bound (scrypt). Measured on a laptop: about 4 to 5 sign-ins per second per process. Run more than one instance and load-test on production-like hardware before a marketing event. Raising `UV_THREADPOOL_SIZE` only helps if free CPU cores exist.
