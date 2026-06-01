# Gap-to-Code Map

| Gap | Add/Update Files |
|---|---|
| Refresh token rotation | `apps/api/src/modules/auth/*`, `prisma/schema.prisma` |
| Device-bound sessions | `Session` model, `session.guard.ts` |
| 2FA | `two-factor` fields in User, `/auth/2fa/*` endpoints |
| Encrypted IMEI vault | `encrypted-identifiers` module, `packages/security-utils` |
| Recovery PDF export | `recovery-reports` module, PDF service |
| Billing entitlements | `subscriptions` module, Stripe webhook controller |
| Push notifications | `notifications` module + mobile `pushService.ts` |
| Geofencing | `location-logs` module + mobile location feature |
| shadcn UI | `apps/web/components/ui/*`, `apps/admin/components/ui/*` |
