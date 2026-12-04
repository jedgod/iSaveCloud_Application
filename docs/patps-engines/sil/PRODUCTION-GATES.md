# Production gates — all mandatory

1. Actual schema compatibility review; no guessed foreign keys or column types.
2. Auth middleware binds session and tenant identity from verified credentials only.
3. KMS/HSM-backed signing key; application services cannot export private key.
4. Signature verification implemented on every receiving device/MDM adapter.
5. Nonce reservation is atomic and durable in PostgreSQL; TTL cleanup is bounded.
6. Audit append is transactional with the authorization/outbox state transition and
   replicated to an independent append-only destination.
7. R6/R7 adapter is authoritative and fails closed; no parallel recovery bypass.
8. Backup readiness checks actual restorable backup and encryption-key availability.
9. Service identities are distinct, scoped, short-lived and revocable.
10. Admin destructive actions require separation of duties and owner authorization.
11. Tests cover concurrency, replay, tenant isolation, service compromise, database outage,
    Redis outage, KMS outage, audit outage, stale attestation and compromised session.
12. Physical-device tests validate platform receipts and actual policy enforcement.
13. Incident response, key compromise, rollback and disaster recovery exercises completed.
14. Independent security review completed; all critical/high findings remediated.
15. Remote wipe remains disabled until explicit release approval and evidence sign-off.

A failed dependency must not result in a permissive fallback. A command may remain
QUEUED only after durable authorization, audit and outbox persistence. Never report
DELIVERED or EXECUTED based solely on enqueue success.
