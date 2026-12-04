/**
 * The only commands this service will ever queue. Arbitrary provider requests (shell, raw InstallProfile, arbitrary AMAPI params) are not accepted:
 * a caller picks a catalog entry and supplies only the whitelisted parameters. Each entry states what the device must be, not just what the plan allows.
 *
 * BYOD (OwnershipType.PERSONAL) privacy rule: device-wide control is never available. Personal devices get inventory (minimised) and selective removal of
 * the managed/work data only. `scope` says what a command touches; 'device' scope requires COMPANY ownership.
 */
import type {EnrollmentType, OwnershipType, Platform} from '../../generated/client';

export type CommandRisk = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type CommandScope = 'inventory' | 'managed_data' | 'device';

export type CommandSpec = {
  /** Plan feature that must be entitled (checked at queue time and again at dispatch time). */
  feature: string;
  risk: CommandRisk;
  scope: CommandScope;
  platforms: Platform[];
  /** Apple: must be supervised. Android: must report DEVICE_OWNER (fully managed / dedicated) management. */
  needsFullControl?: boolean;
  /** Needs the device to be in lost mode already. */
  needsLostMode?: boolean;
  /** Whitelisted parameter names and their max length; anything else is rejected, never forwarded. */
  params?: Record<string, {max: number; required?: boolean}>;
};

export const COMMAND_CATALOG: Record<string, CommandSpec> = {
  DeviceInformation: {feature: 'device.inventory', risk: 'LOW', scope: 'inventory', platforms: ['IOS', 'IPADOS', 'ANDROID']},
  DeviceLock: {feature: 'device.remote_lock', risk: 'HIGH', scope: 'device', platforms: ['IOS', 'IPADOS', 'ANDROID'], needsFullControl: true, params: {message: {max: 200}, phoneNumber: {max: 32}}},
  EnableLostMode: {
    feature: 'device.lost_mode', risk: 'HIGH', scope: 'device', platforms: ['IOS', 'IPADOS', 'ANDROID'], needsFullControl: true,
    params: {message: {max: 200, required: true}, phoneNumber: {max: 32}, footnote: {max: 100}},
  },
  DisableLostMode: {feature: 'device.lost_mode', risk: 'HIGH', scope: 'device', platforms: ['IOS', 'IPADOS', 'ANDROID'], needsFullControl: true},
  PlayLostModeSound: {feature: 'device.lost_mode', risk: 'MEDIUM', scope: 'device', platforms: ['IOS', 'IPADOS'], needsFullControl: true, needsLostMode: true},
  RestartDevice: {feature: 'device.remote_lock', risk: 'HIGH', scope: 'device', platforms: ['IOS', 'IPADOS', 'ANDROID'], needsFullControl: true},
  /** Removes only managed/work data: Apple RemoveProfile (User Enrollment), Android work-profile removal. The BYOD-safe "leave" action. */
  RetireDevice: {feature: 'device.inventory', risk: 'MEDIUM', scope: 'managed_data', platforms: ['IOS', 'IPADOS', 'ANDROID']},
  /** Full erase. Company-owned only, dual-approved, with a typed confirmation and step-up. */
  EraseDevice: {feature: 'device.erase', risk: 'CRITICAL', scope: 'device', platforms: ['IOS', 'IPADOS', 'ANDROID'], needsFullControl: true},
};

export const COMMAND_TTL_MS: Record<CommandRisk, number> = {
  LOW: 24 * 3600_000,
  MEDIUM: 6 * 3600_000,
  HIGH: 2 * 3600_000, // a lock or lost-mode request that has not reached the device within 2h is stale: do not fire it later
  CRITICAL: 30 * 60_000,
};

/** Enrollment types that are personally owned by definition; a COMPANY ownership claim on one of these is refused at enrollment. */
export const PERSONAL_ENROLLMENTS: EnrollmentType[] = ['APPLE_USER_ENROLLMENT', 'ANDROID_WORK_PROFILE'];
export const COMPANY_ENROLLMENTS: EnrollmentType[] = ['APPLE_ADE', 'ANDROID_FULLY_MANAGED', 'ANDROID_DEDICATED'];

export function enrollmentAllowedFor(ownership: OwnershipType, type: EnrollmentType, platform: Platform): string | null {
  const applePlatform = platform === 'IOS' || platform === 'IPADOS';
  const isApple = type.startsWith('APPLE_');
  if (applePlatform !== isApple) return 'That enrollment type does not match the device platform';
  if (ownership === 'PERSONAL' && !PERSONAL_ENROLLMENTS.includes(type) && type !== 'APPLE_DEVICE_ENROLLMENT') return 'Personally owned devices can only use User Enrollment or a work profile';
  if (ownership === 'PERSONAL' && type === 'APPLE_DEVICE_ENROLLMENT') return 'Personally owned Apple devices use User Enrollment, which separates work data from personal data';
  if (ownership === 'COMPANY' && PERSONAL_ENROLLMENTS.includes(type)) return 'Company-owned devices use automated or full-device enrollment';
  return null;
}

/** Strips any parameter that is not whitelisted for the command and enforces length limits. Throws a message safe to show the caller. */
export function sanitizeParams(spec: CommandSpec, input: Record<string, unknown> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  const allowed = spec.params ?? {};
  for (const key of Object.keys(input ?? {})) {
    if (!allowed[key]) throw new Error(`Parameter "${key}" is not allowed for this command`);
  }
  for (const [key, rule] of Object.entries(allowed)) {
    const value = (input ?? {})[key];
    if (value == null || value === '') {
      if (rule.required) throw new Error(`Parameter "${key}" is required`);
      continue;
    }
    if (typeof value !== 'string') throw new Error(`Parameter "${key}" must be text`);
    if (value.length > rule.max) throw new Error(`Parameter "${key}" is too long`);
    // No control characters: lost-mode text is shown on a lock screen and must not carry markup or escape sequences.
    if (/[\u0000-\u001f<>]/.test(value)) throw new Error(`Parameter "${key}" contains characters that are not allowed`);
    out[key] = value;
  }
  return out;
}
