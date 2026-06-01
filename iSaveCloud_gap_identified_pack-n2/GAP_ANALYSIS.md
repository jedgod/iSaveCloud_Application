# iSaveCloud Gap Analysis Pack

This pack identifies what remains before iSaveCloud can move from enterprise scaffold to production-ready product.

## Current Status
The codebase now contains a monorepo foundation with:
- NestJS API scaffold
- PostgreSQL/Prisma database layer
- Next.js user portal
- Next.js admin portal
- Expo React Native mobile app structure
- Shared packages
- Docker Compose infrastructure
- Core device, theft-mode, recovery-report, vault, cloud-file, billing, notification, and audit modules

## Remaining Gaps

### 1. Production Authentication
Current scaffold supports auth structure, but production needs:
- Refresh-token rotation
- Device-bound sessions
- 2FA verification flow
- Passkey/WebAuthn support
- Account recovery flow
- Session revocation dashboard

### 2. Real Mobile Native Integrations
Needed for Expo/React Native:
- Location permission implementation
- Background location task
- Push notification registration
- SecureStore token persistence
- Biometric unlock
- Native device metadata capture where allowed
- Platform-specific limitation handling

### 3. Cloud Storage Adapter
Needed:
- S3/R2 signed upload URLs
- File checksum validation
- Encrypted metadata storage
- Virus scanning hook
- Retention policy
- Proof-of-purchase upload flow

### 4. Maps + Geofencing
Needed:
- Map provider integration
- Last known location UI
- Geofence creation
- Movement alert rules
- Location privacy controls

### 5. Billing + Monetization
Needed:
- Stripe product setup
- Checkout session API
- Webhook signature verification
- Subscription entitlement middleware
- Plan limits for devices, vault storage, reports, and recovery exports

### 6. Recovery Report Generation
Needed:
- PDF generation
- Police report template
- Insurance report template
- Device blacklist instruction packet
- Evidence chain timeline export

### 7. Admin Operations
Needed:
- Support user lookup
- Stolen-device case review
- Audit log filters
- Subscription management
- Abuse/fraud monitoring

### 8. Production Security
Needed:
- KMS-backed encryption keys
- Secrets manager
- Rate limiting
- IP/device fingerprinting
- Security headers
- Structured audit events
- Pen-test checklist

### 9. Testing
Needed:
- Unit tests
- API integration tests
- Prisma seed/test database
- E2E web tests
- Mobile screen smoke tests

### 10. Deployment
Needed:
- CI/CD pipelines
- Environment separation
- Backup/restore plan
- Observability stack
- Error tracking
- Container registry deployment

## Priority Order
1. Auth/session hardening
2. Device registration + encrypted identifiers
3. Theft mode + recovery report
4. Location + notifications
5. Billing + plan enforcement
6. Admin case management
7. Production storage + deployment
