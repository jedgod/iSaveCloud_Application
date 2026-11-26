# DATABASE-MIGRATION-EVIDENCE

NOT RUN. No evidence recorded yet.

## Local DEVELOPMENT database migration, 2026-11-26 (not production, not the release rehearsal)
- Target: the developer's local `isavecloud` database (PostgreSQL 18.3, 34 users, 10 devices), used by the PM2 dev API. It was missing `r6_device_keys`, `r6_rate_limits` and the R7 audit tables, which made the phone's device-agent calls fail with HTTP 500 / 503.
- Authorised by the owner ("do option 1 & 2"). Backup first: `pg_dump -Fc` to a file outside the repository, verified with `pg_restore --list` (100 table-data entries), 303,899 bytes, SHA-256 `af48c1508a3be904341e56fba7ca641b9aa8f76c2102afeed5f3936cb8a17278`.
- Applied, one transaction per file, in order, all succeeded: `20261123_r6_device_attestation.sql`, `20261124_r7_zero_trust.sql`, `20261125_r6_rate_limits.sql`, `20261125_r7_audit_checkpoints.sql`, `20261126_idrims_001_catalog.sql`, `20261126_idrims_002_catalog_media.sql`. The only DROP statements are triggers that are recreated immediately; no data statements. Row counts before and after: 34 users, 10 devices.
- Result observed on the Galaxy A03s: Dashboard and Devices load, the device reports ONLINE with a fresh sync, `attestation/enroll` now answers 403 STEP_UP_REQUIRED (correct) instead of 500.
- This is NOT the production migration rehearsal (`npm run rehearse:r6-migrations` on a production-like copy) and does not satisfy that gate, which remains NOT RUN.

