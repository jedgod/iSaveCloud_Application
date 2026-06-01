# Production Hardening Checklist

- [ ] Stripe live keys configured
- [ ] Stripe webhook endpoint verified
- [ ] Admin RBAC enabled globally
- [ ] Audit logging applied to admin, auth, files, billing, vault
- [ ] S3/R2/MinIO private bucket configured
- [ ] Bucket CORS allows only trusted frontend origins
- [ ] Multipart upload tested with 5GB+ files
- [ ] Preview worker deployed separately from API
- [ ] Redis persistence and monitoring enabled
- [ ] SMTP provider configured
- [ ] E2E tests passing
- [ ] API rate limiting enabled
- [ ] Security headers enabled
- [ ] Backups configured for PostgreSQL
- [ ] Object storage lifecycle policies configured
- [ ] Error monitoring added
