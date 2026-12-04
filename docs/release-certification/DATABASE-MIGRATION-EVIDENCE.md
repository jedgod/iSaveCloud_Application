# DATABASE-MIGRATION-EVIDENCE

NOT RUN. No evidence recorded yet.

## Local DEVELOPMENT database migration, 2026-11-26 (not production, not the release rehearsal)
- Target: the developer's local `isavecloud` database (PostgreSQL 18.3, 34 users, 10 devices), used by the PM2 dev API. It was missing `r6_device_keys`, `r6_rate_limits` and the R7 audit tables, which made the phone's device-agent calls fail with HTTP 500 / 503.
- Authorised by the owner ("do option 1 & 2"). Backup first: `pg_dump -Fc` to a file outside the repository, verified with `pg_restore --list` (100 table-data entries), 303,899 bytes, SHA-256 `af48c1508a3be904341e56fba7ca641b9aa8f76c2102afeed5f3936cb8a17278`.
- Applied, one transaction per file, in order, all succeeded: `20261123_r6_device_attestation.sql`, `20261124_r7_zero_trust.sql`, `20261125_r6_rate_limits.sql`, `20261125_r7_audit_checkpoints.sql`, `20261126_idrims_001_catalog.sql`, `20261126_idrims_002_catalog_media.sql`. The only DROP statements are triggers that are recreated immediately; no data statements. Row counts before and after: 34 users, 10 devices.
- Result observed on the Galaxy A03s: Dashboard and Devices load, the device reports ONLINE with a fresh sync, `attestation/enroll` now answers 403 STEP_UP_REQUIRED (correct) instead of 500.
- This is NOT the production migration rehearsal (`npm run rehearse:r6-migrations` on a production-like copy) and does not satisfy that gate, which remains NOT RUN.

## Demo data removed from the Activity Log, 2026-11-26 (commit c5736b6)
- Code: the server no longer fills an empty Activity Log with four made-up entries (`seedActivity`), the unused family-contact seed (`seedFamilyContacts`: "Michael Coffie", "Mom") is gone, and a request with no signed-in user is refused with 401 instead of falling back to a shared `local-demo-user`. Tests: 8 in `v97-trigger-activity.integration.test.js` (a new account's log starts empty; the cleanup removes exactly the four demo entries and nothing else; running it twice is safe) plus the related suites v81, v86, v88, v89, v91 (93 tests) all pass against PostgreSQL.
- Migration `20261129_remove_demo_activity_log.sql`: deletes rows matching exactly the four demo entries (type, title, text, severity). Production databases that ever served the old build will contain them for every account that opened the Activity Log; this migration must be in the production migration set (NOT RUN in production).
- Local DEVELOPMENT database (the developer's `isavecloud`): 36 demo rows across 9 accounts of 59 log rows. Table backup first (`pg_dump -t mobile_activity_logs`, 5,977 bytes, kept outside the repo), then the migration in one transaction: 23 rows remain, 0 demo.
- Verified on the Galaxy A03s: Activity Log shows 16 events, 0 warnings (before: 20 and 1); the Recovery category is empty.
- Still present in the dev database, not touched (not part of the log): 4 demo `family_contacts` rows ("Michael Coffie", "Mom").

## Demo family contacts removed, 2026-11-26 (commit f813eb5)
- Migration `20261129_remove_demo_family_contacts.sql` deletes exactly the two seeded contacts (name, e-mail, role and status must all match: "Michael Coffie"/michael@example.com and "Mom"/mom@example.com) and nothing else; safe to run twice. Test in `v97-trigger-activity.integration.test.js` (real contacts that share a name or an address survive). It must be in the production migration set (NOT RUN in production).
- Local DEVELOPMENT database: 4 demo contacts across 2 accounts (the table's only rows). Table backup first (`pg_dump -t family_contacts`, 2,334 bytes, outside the repo), then the migration in one transaction: 0 rows remain.

