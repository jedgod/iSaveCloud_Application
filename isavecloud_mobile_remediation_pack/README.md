# iSaveCloud Mobile Remediation Pack

Production-oriented remediation for the diagnosed mobile prototype.

Implemented foundations:
- Secure session persistence with Expo SecureStore
- Short-lived access-token refresh and revocation flow
- Biometric confirmation for sensitive actions
- One environment-specific HTTPS API origin
- Timeouts, sanitized errors, Zod validation and idempotency keys
- Server-controlled device trust
- Device command lifecycle: queued, delivered, acknowledged, executed, verified/failed
- Background location opt-in scaffold with disclosure and retention boundaries
- Backup manifests, hashes, commit and restore-verification flow
- Server-authoritative billing entitlements
- React Navigation, React Query, tests and CI

Important: remote lock/wipe requires Android Device Owner/DPC or supervised iOS MDM. The UI must never claim physical execution until verified by an authenticated device agent.

## Install
```bash
cd apps/mobile/iSaveCloudApp
npm install
cp .env.example .env
npm run typecheck
npm test
npm run start
```
