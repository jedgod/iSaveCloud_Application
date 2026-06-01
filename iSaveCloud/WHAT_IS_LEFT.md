# iSave Cloud — What Is Left After This Pack

This pack gives you a strong runnable monorepo scaffold: NestJS API, Prisma/PostgreSQL schema, Docker Compose, Next.js shadcn-style user portal, admin portal, shared packages, docs, and mobile folder placeholders.

## 1. Remaining Production Work

### A. Real authentication hardening
- Replace development JWT secrets with strong secrets from a vault.
- Add refresh-token rotation and session revocation.
- Add real 2FA using TOTP or WebAuthn/passkeys.
- Add OAuth/OIDC providers: Google, Apple, Microsoft.

### B. Device-native integrations
- Android: integrate DevicePolicyManager where allowed, FusedLocationProviderClient, notification listeners, and Play Services.
- iOS: integrate CoreLocation, APNs, Find My setup guidance, and limited background modes.
- Do not promise consumer iOS remote lock or wipe-prevention from a third-party app.

### C. Push notifications
- Add Firebase Cloud Messaging for Android.
- Add APNs for iOS.
- Store push tokens per device.
- Add background notification handlers in the mobile app.

### D. Maps and location
- Add Google Maps, MapLibre, or MapKit UI.
- Add geofencing and movement anomaly rules.
- Add privacy consent flows and location retention controls.

### E. Encrypted file storage
- Connect S3, Cloudflare R2, or GCS.
- Replace local storage adapters with signed upload URLs.
- Add antivirus scanning and file-type validation.

### F. Billing
- Connect Stripe products and webhooks.
- Enforce limits: free devices, storage quota, vault quota, family/business plans.

### G. Admin operations
- Add support-ticket workflow.
- Add admin impersonation with strict audit logs.
- Add stolen-device review queues.

### H. Compliance and release readiness
- Privacy policy, terms, data-retention policy.
- GDPR/CCPA deletion/export flows.
- Security testing, rate limits, audit exports, backups.

## 2. Best Next Coding Order

1. Run PostgreSQL with Docker Compose.
2. Run Prisma migration and seed.
3. Start the API.
4. Start the web portal.
5. Add mobile authentication screens.
6. Add real push notification registration.
7. Add map/location UI.
8. Add file storage provider.
9. Add Stripe billing.
10. Add production CI/CD.
