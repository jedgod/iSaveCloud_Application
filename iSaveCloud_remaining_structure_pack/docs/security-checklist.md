# Security Checklist

- [ ] JWT secrets rotated
- [ ] Refresh token hashed at rest
- [ ] Password hashing uses Argon2 or bcrypt
- [ ] Vault encryption uses AES-256-GCM
- [ ] Object storage buckets are private
- [ ] Signed URLs expire quickly
- [ ] Rate limiting enabled
- [ ] Admin routes require RBAC
- [ ] Audit logs are append-only
- [ ] Stripe webhooks verify signature
