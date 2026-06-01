# Production Readiness Checklist

## Backend
- [ ] Enable JWT refresh-token rotation
- [ ] Add rate limiting globally
- [ ] Add request ID middleware
- [ ] Add structured logging
- [ ] Add Sentry/OpenTelemetry
- [ ] Add API versioning
- [ ] Add Swagger docs
- [ ] Add health/readiness endpoints

## PostgreSQL/Prisma
- [ ] Add migration review process
- [ ] Add backups
- [ ] Add PITR recovery
- [ ] Add indexes for userId/deviceId/status/date columns
- [ ] Add audit-log retention policy

## Security
- [ ] Replace local encryption key with KMS
- [ ] Add 2FA enforcement for reveal/export actions
- [ ] Add RBAC checks to admin endpoints
- [ ] Encrypt device identifiers before persistence
- [ ] Add file upload validation

## Web + shadcn/UI
- [ ] Add real login session
- [ ] Wire dashboard to API
- [ ] Add protected layouts
- [ ] Add loading and error states
- [ ] Add device registration form validation

## Mobile
- [ ] Add SecureStore session storage
- [ ] Add biometric unlock
- [ ] Add push token registration
- [ ] Add background location permission flow
- [ ] Add offline queue replay
