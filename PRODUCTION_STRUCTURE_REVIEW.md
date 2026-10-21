# Structure and production readiness review

Review date: October 21, 2026.

## Source of truth

| Area | Active source | Purpose |
| --- | --- | --- |
| Web | `apps/web` | Next.js user interface and same-origin API proxy |
| API | `apps/api/src/index.js` | Express runtime, authentication, device and storage routes |
| Mobile | `apps/mobile/iSaveCloudApp` | Expo/native application |
| Shared contracts | `packages/shared-contracts` | Web/mobile API contracts |
| Shared UI and language | `packages/ui`, `packages/shared` | Common components and translations |
| Release automation | `.github/workflows/release.yml` | Release validation and mobile builds |

The root contains legacy applications and numerous historical implementation packs. They are not npm workspace application entry points. Keep them as reference material; implement new work in the active sources above. No archive directories were deleted or moved during this review.

## Changes made

- Shared navigation remains available on small screens, including the account menu.
- Vault appears consistently across routes. Active links expose their current-page state to assistive technology.
- The shared app shell provides a keyboard skip link and visible focus indicators.
- Session validation displays progress, aborts after 12 seconds, and offers retry on connection or service errors. Only an HTTP 401 redirects to login, preserving the requested path and query.
- Route changes hide previously authorized content until the next session check succeeds.
- Missing pages and route rendering failures provide recovery actions without exposing error details.
- Login prioritizes the form on phones and accepts both existing return-path query conventions. Placeholder social/passkey/biometric controls, unsupported certification badges, and empty legal links were removed; legal publication remains a launch requirement.
- Production builds no longer invoke the development script that stops processes listening on port 3800.
- The passkey browser library used by account settings is declared in the web workspace and lockfile. Missing shared-contract workspace entries were synchronized in the lockfile while preserving unrelated dependency records.
- Release verification now includes web type checking and the production build.
- The web ESLint configuration is isolated from the root React Native configuration and uses Next.js rules.
- Settings icons in tuple arrays have stable React keys, resolving the blocking web lint errors. Deprecated Next.js development indicator options were updated.
- Local API secrets, browser profile data, and runtime stdout/stderr logs are excluded from Git.

## Deployment requirements

Production web proxy requests require an explicitly configured backend base, such as `INTERNAL_API_BASE_URL=https://api.example.com/api`. Development localhost fallbacks are intentionally disabled in production. Never enable development authentication as a deployment workaround.

Run from the root:

```text
npm ci
node --test scripts/test-web-session.cjs
npm --workspace @isavecloud/web run typecheck
npm run web:build
npm --workspace @isavecloud/api run test:parity
npm --workspace @isavecloud/mobile run typecheck
```

Use a clean CI installation to validate lockfile reproducibility. Local dependencies were inconsistent at the start of this review: web type checking could not resolve the passkey browser library, and the initial production build failed to resolve internal Next.js modules.

## Remaining launch gates

Validation completed locally: the production web build completed and generated all 37 pages; web TypeScript checking passed after dependency recovery; the session guard regression test passed; API parity and ownership-document suites passed (6 tests); and the three API entry/security/readiness syntax checks passed. Web lint passes with existing image optimization and hook-dependency warnings after isolating its configuration, restoring the incomplete local JSX accessibility plugin, and fixing Settings array keys. Visual verification against a staging API remains required.

These UI and build changes do not establish complete production readiness. The existing `MARKET_READY_CHECKLIST.md` remains the release gate for independently verified security, tenant isolation, device commands, billing, privacy, account deletion, monitoring, disaster recovery, and physical-device behavior.

The login page still links to `/forgot-password`, but that route is absent from the current build. A complete, tested password-reset flow and published legal pages remain concrete user-facing launch blockers.

Before release, manually verify narrow-screen navigation, keyboard access, session expiry, offline/retry behavior, invalid links, account switching, and all destructive device actions against a staging API. Confirm device commands are described as completed only after server verification.
