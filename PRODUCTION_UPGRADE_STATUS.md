# Native control, enrollment, recovery, and market upgrade

Implemented in the existing application architecture:

- Android React Native bridge for capability reporting, admin activation,
  lock, Device Owner-only Lost Mode, alarm control, and reboot restoration
- Native capability and enrollment controls added to existing device cards
- Server-side capability compliance records and signed heartbeat gate
- Authenticated owner-scoped enrollment status with fail-closed external connectors
- Same-device recovery restrictions and protected recovery cases
- Integrity-signed recovery reports and evidence/event storage foundations
- Consent history, location-history deletion, account-deletion grace period,
  session revocation, support tickets, feature flags, and readiness health
- Existing settings design extended with destructive-action confirmations
- Production container, EAS profiles, tag-triggered release verification,
  launch checklist, legal-review warning, and production environment template

External launch blockers intentionally remain gated:

- Android Management API/Managed Google Play organization and policy connector
- Apple Business Manager, signed MDM enrollment, APNs MDM, and check-in processing
- FCM/APNs command delivery and hardware-backed per-device signatures
- Store products, receipt validation, refund/cancellation testing
- Account-deletion background worker and retention-exception review
- Legal approval, penetration test, accessibility/store review, observability,
  incident response, and physical-device verification matrix

No connector returns simulated enrollment success when credentials or the
external provider implementation is absent.
