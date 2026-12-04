export const REMOTE_PROTECTION_PORTS = {
  devices: Symbol('ManagedDeviceRepository'),
  actions: Symbol('RemoteActionRepository'),
  dispatcher: Symbol('RemoteCommandDispatcher'),
  audit: Symbol('AppendOnlyAuditWriter'),
  entitlements: Symbol('EntitlementReader'),
  secondApprover: Symbol('SecondApproverVerifier'),
  stepUp: Symbol('StepUpVerifier'),
  platformAdapter: Symbol('PlatformProtectionAdapter'),
} as const;
