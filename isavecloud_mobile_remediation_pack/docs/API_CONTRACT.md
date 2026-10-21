# Required API contract

Authentication: `/v1/auth/login`, `/refresh`, `/logout`, password reset, email verification, MFA enrollment, session listing/revocation.

Devices: server assigns trust status. Register public key and installation identity; never accept `verified` from the client.

Commands: `/v1/devices/:id/commands` and `/v1/device-commands/:id` with authenticated transitions: queued → delivered → acknowledged → executed → verified/failed.

Backup: upload sessions, signed chunk URLs, commit, restore test, restore job and status endpoints.

Billing: receipt validation, entitlement endpoint, App Store/Play server notifications. API is authoritative.

Location: batched upload, consent update, retention policy and delete-history endpoints.
