# Mobile remediation status

Implemented without changing the existing visual design:

- SecureStore session persistence and secure installation identity
- Inactivity lock with biometric reauthentication
- Biometric confirmation for remote location, command, and protected-data actions
- A single environment-specific API base, production HTTPS enforcement, request timeout, sanitized errors, optional response schemas, and idempotency keys
- Server-controlled device trust (the client no longer submits `verified`)
- SQLite offline job and backup-manifest foundations
- Feature-gated backup manifest/commit and restore-verification foundation
- Feature-gated background location task and native disclosures
- Server-authoritative billing receipt/entitlement service foundations
- Strict TypeScript and mobile verification scripts

Server/native work still required before enabling the corresponding flags:

- Auth refresh/revocation endpoints and rotating session metadata
- Device-agent signed command delivery, acknowledgement, execution, and verification
- Backup upload/commit/restore endpoints and automated restore testing
- App Store/Play purchase SDK integration and receipt-validation endpoint
- Location consent, retention, upload-worker, and delete-history endpoints

Keep `EXPO_PUBLIC_ENABLE_BACKGROUND_LOCATION`, `EXPO_PUBLIC_ENABLE_BACKUP`, and
`EXPO_PUBLIC_ENABLE_BILLING` false until those contracts are deployed.
