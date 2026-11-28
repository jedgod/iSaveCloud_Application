# Retired scaffold - NOT the app

Everything under this root `src/` folder (placeholder screens, an in-memory `DeviceRepository`, `revenuecat.ts`, the AsyncStorage session helpers) is **not part of the product** and is not shipped.
It stays only until it is deleted; do not wire it in, and do not copy its storage or billing code.

- The mobile app is `apps/mobile/iSaveCloudApp` (entry `index.js` -> `src/App.tsx`).
- The API is `apps/api`; the web app is `apps/web`.
- Billing on mobile is web checkout (`/billing/checkout`); the server is the entitlement authority. `revenuecat.ts` has no key and is unused.
