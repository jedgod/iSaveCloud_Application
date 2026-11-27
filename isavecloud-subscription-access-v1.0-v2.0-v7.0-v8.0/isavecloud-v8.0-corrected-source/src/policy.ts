export const policies = {
  free: { 'devices.register': 2, 'backup.create': 5, 'storage.bytes': 1_073_741_824, 'recovery.report': 1, 'ai.recovery': 0 },
  plus: { 'devices.register': 10, 'backup.create': 100, 'storage.bytes': 107_374_182_400, 'recovery.report': 20, 'ai.recovery': 50 },
  premium: { 'devices.register': 50, 'backup.create': 1000, 'storage.bytes': 1_099_511_627_776, 'recovery.report': 200, 'ai.recovery': 500 },
  enterprise: { 'devices.register': null, 'backup.create': null, 'storage.bytes': null, 'recovery.report': null, 'ai.recovery': null }
} as const;
export type Plan = keyof typeof policies;
export type Feature = keyof typeof policies.free;
export const features = Object.keys(policies.free) as Feature[];
export function entitlement(plan: Plan, feature: Feature): number | null { return policies[plan][feature]; }
