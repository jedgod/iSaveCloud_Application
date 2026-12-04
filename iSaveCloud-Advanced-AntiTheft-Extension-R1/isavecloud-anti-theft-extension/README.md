# iSaveCloud Advanced Anti-Theft & Remote Protection Extension

Additive NestJS/Prisma implementation pack for the existing `isavecloud-mdm` service.

## Scope

This pack adds a policy-first orchestration layer for:

- Remote lock, supported Lost Mode, supported alarm, and location requests.
- Platform-specific reset-hardening policy requests (Android Enterprise FRP/reset restrictions; supervised iOS erase restrictions/Activation Lock management where supported).
- Two-person approval for destructive erase requests.
- Command lifecycle states that do not equate queue acceptance with device execution.
- Tenant, ownership, enrollment, risk, capability, and BYOD checks.
- Desktop web API client and React panel examples.
- Missing-device recovery case orchestration that preserves references to existing cloud backup recovery points.

## Important integration boundary

This is an **extension pack**, not a replacement for the latest R2 repository. The current R2 source was not supplied in this turn. The earlier v1.0 archive is only a small starter scaffold, so this package deliberately defines ports that must be wired to the existing R2 repositories, queue, audit chain, Apple adapter, Android Management API adapter, subscription service, and recovery service.

Do not copy the Prisma fragment blindly: merge its enum/model into the existing `mdm` schema and adapt relation names and indexes to the current schema. Do not run migrations until reviewed against a backup and the current migration history.

## Required existing services to bind

Implement the interfaces in `src/remote-protection/interfaces/ports.ts` using the existing R2 code:

- `ManagedDeviceRepository`: fetch the device using both tenant ID and device ID.
- `RemoteCommandDispatcher`: enqueue a provider-native command and return a command ID. It must not mark it completed.
- `RemoteActionRepository`: idempotent request persistence and status transitions.
- `AppendOnlyAuditWriter`: append to the existing tamper-evident audit chain.
- `EntitlementReader`: read current plan entitlements at request time and again in the worker immediately before dispatch.
- `PlatformProtectionAdapter`: call the existing Apple MDM / Android Management API adapters.
- `SecondApproverVerifier`: verify a distinct, authorized second administrator and recent step-up authentication.
- `StepUpVerifier`: require recent step-up authentication for remote protection actions.
- Recovery gateways: connect to the existing Recovery case, backup inventory, and append-only evidence services.

## API integration

Mount `RemoteProtectionController` under `/mdm`. Apply the platform's real authentication, tenant-context, RBAC, CSRF (where cookie sessions are used), rate-limit, and step-up guards. The controller contains placeholder guard names; replace them with the existing R2 guards. Never accept `tenantId`, `actorId`, ownership, supervision, risk score, or capability claims from the request body.

## Safety rules implemented in the service

- BYOD devices cannot be remotely locked, located, put in MDM Lost Mode, or fully erased by this engine.
- Personal Android Work Profile removal is not treated as full-device erase.
- Reset hardening is a supported policy request, not a promise that all recovery/firmware reset paths can be blocked.
- High-risk actions are blocked at risk score >= 80, except disabling Lost Mode.
- Erase requires a company-owned device, exact typed confirmation, a distinct second approver, and current entitlement.
- A queued or provider-accepted command is never reported as completed. Completion requires the provider/device result callback.
- Location requests are limited to eligible corporate-managed devices in this MDM path. Personal location sharing should be a separate, explicit, revocable, consent-based app feature.
- No covert tracking, security bypass, bootloader bypass, FRP/Activation Lock bypass, or hidden persistence is implemented.

## Command lifecycle

`AWAITING_APPROVAL -> QUEUED -> SENT -> ACKNOWLEDGED | FAILED | EXPIRED`

For policy operations, use the existing policy deployment/reporting lifecycle. `ACKNOWLEDGED` means the provider/device confirmed the requested operation; it is not inferred from HTTP 200 or queue insertion.

## Integration steps

1. Compare these ports with the existing R2 service interfaces.
2. Merge the Prisma fragment and write a forward-only migration after reviewing the live schema.
3. Bind repository/dispatcher/audit/entitlement/provider implementations in the existing MDM module.
4. Replace placeholder guards with the existing R2 guards and ensure tenant ID comes from verified auth context.
5. Add worker-side entitlement, ownership, risk, and capability revalidation immediately before provider dispatch.
6. Map each `RemoteAction` to an existing Apple or Android provider-supported operation; reject unsupported combinations.
7. Add provider callback mapping to the existing command-response lifecycle.
8. Run the existing 199-test suite, bridge tests, migration guard, and new unit/integration tests.
9. Test only on staging-owned devices enrolled by the certification run. Do not test destructive operations on production or personal BYOD devices.

## Platform capability notes

- Apple: `DeviceLock`, `EnableLostMode`, `DisableLostMode`, and `PlayLostModeSound` are MDM operations with eligibility constraints. Managed Lost Mode location is for eligible supervised devices; this is not continuous GPS tracking.
- Android: use Android Management API command/policy capabilities for the specific enterprise enrollment mode. Work Profile capabilities differ from fully managed device capabilities.
- Anti-reset: Android Enterprise factory-reset restrictions and EFRP are not an absolute guarantee against every physical/service/firmware reset. iOS supervised restrictions and Activation Lock management are distinct mechanisms and have their own eligibility and token-handling requirements.
- Remote commands require device connectivity to the platform management service. Wi-Fi is not a bypass channel; a powered-off/offline device cannot receive a command until it reconnects.

## Security checklist

- [ ] Use real R2 authentication, tenant context, RBAC and step-up guards.
- [ ] Enforce tenant-scoped device reads in SQL, not after fetching a global record.
- [ ] Enforce entitlements both at request and worker dispatch time.
- [ ] Revalidate ownership, enrollment, risk, capability and consent at dispatch time.
- [ ] Use an outbox/queue transaction pattern and idempotency keys.
- [ ] Keep provider credentials and bypass/recovery tokens server-side under KMS-backed encryption.
- [ ] Do not log APNs tokens, push magic, identity certs, FRP secrets, Activation Lock bypass codes, or precise location payloads unnecessarily.
- [ ] Require two distinct authorized people for erase, with step-up authentication and immutable audit evidence.
- [ ] Ensure API response says `QUEUED`/`SENT`, not `SUCCESS`, until device/provider result is received.
- [ ] Apply retention, access, export, and deletion policies to location/evidence records.

This pack is not production-certified. Real Apple/Google accounts, devices, staging deployment, independent security review, and privacy/legal review remain necessary.

## Provider registration sketch

The `RemoteProtectionModule.register()` binding providers must use the exported tokens. For example:

```ts
import { REMOTE_PROTECTION_PORTS } from './remote-protection.tokens';
import { THEFT_RECOVERY_PORTS } from './theft-recovery.service';

RemoteProtectionModule.register({
  devices: { provide: REMOTE_PROTECTION_PORTS.devices, useExisting: MdmManagedDeviceRepository },
  actions: { provide: REMOTE_PROTECTION_PORTS.actions, useExisting: PrismaRemoteActionRepository },
  dispatcher: { provide: REMOTE_PROTECTION_PORTS.dispatcher, useExisting: ExistingTransactionalMdmDispatcher },
  audit: { provide: REMOTE_PROTECTION_PORTS.audit, useExisting: ExistingTamperEvidentAuditWriter },
  entitlements: { provide: REMOTE_PROTECTION_PORTS.entitlements, useExisting: ExistingEntitlementService },
  secondApprover: { provide: REMOTE_PROTECTION_PORTS.secondApprover, useExisting: ExistingSecondApproverVerifier },
  stepUp: { provide: REMOTE_PROTECTION_PORTS.stepUp, useExisting: ExistingStepUpVerifier },
  platformAdapter: { provide: REMOTE_PROTECTION_PORTS.platformAdapter, useExisting: ExistingPlatformProtectionAdapter },
  recoveryDevices: { provide: THEFT_RECOVERY_PORTS.devices, useExisting: MdmManagedDeviceRepository },
  recoveryCases: { provide: THEFT_RECOVERY_PORTS.cases, useExisting: ExistingRecoveryCaseService },
  backupPreservation: { provide: THEFT_RECOVERY_PORTS.backups, useExisting: ExistingBackupInventoryService },
  recoveryEvidence: { provide: THEFT_RECOVERY_PORTS.evidence, useExisting: ExistingRecoveryEvidenceWriter },
});
```

Replace illustrative class names with the actual providers in the R2 monorepo. Ensure the MDM module imports the modules that export those providers.
