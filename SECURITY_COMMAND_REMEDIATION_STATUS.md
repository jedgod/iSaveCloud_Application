# Session and secure-command remediation

Implemented in the existing Express/PostgreSQL and Expo architecture:

- 15-minute access tokens carrying a server session ID
- SecureStore persistence and single-flight mobile refresh
- Refresh-token rotation using high-entropy tokens and keyed hashes
- Refresh-family reuse detection and revocation
- Server logout, session listing, and session revocation endpoints
- Production rejection of legacy access tokens without session IDs
- Server-owned device trust; registration always begins as `pending`
- Verified devices required for sensitive remote commands
- Mandatory command idempotency keys, nonce, expiry, and server signature
- `QUEUED` issuance without falsely changing physical device state
- Signed acknowledgement and result endpoints with timestamp validation
- One-time nonce storage and replay rejection
- Device status changes only after a verified successful execution result
- Legacy unsigned command-status endpoints disabled
- Mobile polling foundation that treats only `VERIFIED` as confirmed success

Required before production command delivery:

- Configure all secrets in `apps/api/.env.security.example` using an approved
  secret manager and rotation process.
- Replace HMAC device-result bootstrap with per-device hardware-backed
  asymmetric keys and challenge enrollment.
- Add an authenticated durable delivery queue plus FCM/APNs wake handling.
- Connect Android Device Owner and Apple MDM native execution paths.
- Add rate limits, centralized security-event storage, alerting, and physical
  enrolled-device tests.

The TypeScript/Prisma/Redis samples in the supplied notepad were translated to
the repository's current CommonJS Express/PostgreSQL stack; they were not
copied over the existing application architecture or visual design.
