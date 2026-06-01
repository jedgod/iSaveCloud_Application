# iSaveCloud Security Hardening Pack

This pack adds production-grade patterns for:

- Zero-trust guards
- Per-route/per-user rate limiting
- IP reputation checks
- Bot detection
- Adaptive authentication
- Session anomaly detection
- Device fingerprinting
- CSP/HSTS/security headers
- CSRF and request sanitization
- Envelope encryption and key rotation service stubs
- Audit and SIEM export hooks
- WAF rules and Nginx hardening

## Required production replacements

The included KMS envelope service has a local development master key fallback. Replace it with AWS KMS, GCP KMS, Azure Key Vault, or HSM-backed key operations before production.
