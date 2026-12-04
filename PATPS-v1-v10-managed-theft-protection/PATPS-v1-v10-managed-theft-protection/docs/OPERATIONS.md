# Operations

- Keep `PATPS_REMOTE_WIPE_ENABLED=false` until every release gate passes.
- If device offline: leave pending until expiry; never claim completed.
- If enrollment revoked: cancel undelivered commands and audit.
- If backup check fails: deny wipe.
- If R7 append fails: rollback command creation.
- If signature/nonce fails: reject and raise security event.
- If APNs/FCM unavailable: do not mark delivered.
- Missing receipt means awaiting confirmation, not success.
- Rollback by disabling feature and stopping worker; do not auto-remove protection.
