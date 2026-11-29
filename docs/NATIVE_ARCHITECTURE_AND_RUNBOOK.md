# iSaveCloud native architecture and runbook

This note describes the active Expo client. The root `src/` directory is retired scaffolding; it is not an app entry point. Native TypeScript is scoped by `apps/mobile/iSaveCloudApp/tsconfig.json` to that workspace's `src/` tree.

## Source of truth

- Native entry: `apps/mobile/iSaveCloudApp/index.js` → `src/App.tsx`.
- Native screens and feature services: `apps/mobile/iSaveCloudApp/src/features/`.
- Native API client: `apps/mobile/iSaveCloudApp/src/services/api.ts`.
- Native secure credentials: `src/security/tokenVault.ts` and Expo SecureStore.
- Native encrypted file and offline-queue operations: `modules/isavecloud-crypto/`.
- API runtime: `apps/api/src/index.js` (Express), with PostgreSQL and migrations under `apps/api/`.
- Web client: `apps/web`; it shares API services but is not the native screen implementation.

## Local setup

Use the root `README.md` for the pinned local API/web ports and Galaxy A03 USB reverse workflow. The phone development build requires the custom native crypto module and Expo Notifications support; Expo Go does not contain these native modules.

Run from the repository root:

```powershell
npm install
npm --workspace @isavecloud/mobile run typecheck
npm --workspace @isavecloud/api run build:engines
npm run api:start
npm run mobile:galaxy
```

The Galaxy launcher forwards Metro (`8081`) and API (`4111`) over `adb reverse`. After restarting ADB, restore USB tunnels for every connected Android device with `powershell -ExecutionPolicy Bypass -File scripts/ensure-mobile-device-reverse.ps1`. Android emulators use `10.0.2.2` for the host API. Physical iOS devices need a reachable HTTPS staging API (or a controlled LAN development endpoint).

## Runtime flows

- Authentication: auth screens → `features/auth/auth.service.ts` → `services/api.ts` → API `/auth/*`. Native access/refresh credentials are stored in SecureStore.
- Session and onboarding: `App.tsx` restores credentials, loads `/onboarding/status`, then renders onboarding or the dashboard. Logout revokes server credentials best-effort and clears account-scoped local queues/caches.
- Device actions: dashboard/device/recovery screens → API command routes. Sensitive account actions require recent authentication; device commands are queued and delivered by the attested device agent.
- Offline events: queued records are encrypted with native AES-256-GCM using a SecureStore key and are scoped to the current account. The in-process queue and command timers run only while the app is foregrounded. This is not an OS-guaranteed background job.
- Backup: selected sources → on-device encryption (`ISCENC01`) → API upload session and signed object URL → server integrity commit. Before a new backup can start, the owner must create/save an `ISCKEY2` recovery code protected by a passphrase. Restore to a new device requires importing that recovery code and passphrase.

## Feature availability

- Vault and Sharing screens intentionally report unavailable. Do not enable them until the native flows are wired to authenticated, owner-scoped storage/sharing endpoints and expiry, revocation, and audit behavior is tested.
- Device recovery commands can be refused when the target is unverified, stale, disputed, same-device, restricted, or when delivery is unavailable. These states are intentional safety outcomes.
- Background backup is push-woken where configured and otherwise depends on the app/device agent running. The JavaScript interval scheduler alone does not guarantee execution after the OS suspends or kills the app.

## Mobile billing decision in this build

The current mobile Plans screen uses authenticated API `/billing/context` and `/billing/checkout`, then opens the server-provided checkout URL. The server owns entitlement state. The native package does not include RevenueCat purchases SDK or native purchase/restore UI. Do not claim in-app-store purchasing or restore-purchase support until that separate integration is implemented and release-policy requirements are reviewed for the target stores.

## Release checklist

1. Build a clean Android development/release binary so the native crypto and notification modules match the JavaScript bundle.
2. Configure a dedicated upload keystore outside the repository; never ship a debug-signed release. Keep signing credentials in the approved build secret store.
3. Inspect the generated release manifest and network config. Production must use HTTPS API and object-storage URLs; development loopback/LAN addresses must not be baked into a production profile.
4. On physical Android, exercise sign-in/MFA, push approval, deep links, biometric fallback, location consent, device registration, command delivery, encrypted backup, protected key recovery on a clean second device, and logout/account switch.
5. For iOS, build on macOS or EAS with Apple signing credentials, then repeat the platform-specific notification, biometric, permission, and backup flows on an iPhone.
6. Run the relevant API scratch-database suites with `RUN_DB_TESTS=1` only against a database explicitly named test/scratch. Do not point these suites at development or production data.
7. Before running `scripts/migrate-raw-backup-keys.js --apply`, take a verified database backup, run its default dry-run, and review its counts and skipped rows.

## Environment and secrets

Keep `.env` and signing materials local or in the authorized secret manager. Only `EXPO_PUBLIC_*` variables are embedded in the client bundle and must never contain server secrets. Production base URLs, API keys, webhook credentials, and upload signing keys must be reviewed independently before release.
