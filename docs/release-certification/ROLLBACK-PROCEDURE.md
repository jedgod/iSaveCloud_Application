# Rollback procedure (UNREHEARSED)

| Component | Procedure |
|---|---|
| API / web | Restore the previous verified image / build |
| Android / iOS | Disable the server-side feature; ship a corrected build |
| PostgreSQL | Version-specific rollback or forward recovery. Migration 20261127_device_transfers.sql is additive; DROP TABLE device_transfers reverses it only while no transfer has completed |
| Ownership transfer | Disable new transfers; completed transfers are never reversed automatically |
| NFC pairing | Disable NFC pairing; QR remains |
| IDRIMS | Disable affected catalog assets; use generic images |
| Location | Disable the affected ingestion path; keep recovery evidence |
| KMS | Suspend signing; keep historical verification keys |
| Redis | Restore verified configuration; reconcile interrupted operations |

Never use a database reset, git reset --hard or a destructive migration reversal as a production rollback.
