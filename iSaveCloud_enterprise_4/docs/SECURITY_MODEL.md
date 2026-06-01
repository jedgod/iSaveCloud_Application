# Security Model
- JWT access token with refresh-token rotation scaffold.
- Vault encryption service scaffold using AES-256-GCM pattern.
- Device trust and session revocation models.
- Audit logging and security event models.
- Storage upload intent pattern to keep frontend from owning storage secrets.

Before production: add KMS/HSM-backed envelope encryption, full MFA, real refresh-token hashing, rate limiting, WAF, SAST/DAST, secret rotation, and penetration testing.
