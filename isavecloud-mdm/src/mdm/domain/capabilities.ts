import type {EnrollmentState, OwnershipType, Platform} from '../../generated/client';
import {COMMAND_CATALOG, CommandSpec} from './command-catalog';

/**
 * What can honestly be offered for a device right now. The answer is derived from verified state, never from the platform name alone
 * (Android Enterprise review, 2026-11-30): a registered phone is not a managed phone, and a queued action is not an applied one.
 */
export type CapabilityStatus = 'available' | 'unsupported' | 'enrollment_required' | 'unverified' | 'blocked_byod' | 'stale' | 'device_inactive' | 'lost_mode_required';

export type Capability = {command: string; status: CapabilityStatus; reason?: string; risk: CommandSpec['risk']};

export type DeviceFacts = {
  platform: Platform;
  ownership: OwnershipType;
  status: string;
  enrollmentState: EnrollmentState;
  isSupervised: boolean;
  /** Android Management API management mode as read back from the provider. */
  androidManagementMode?: 'DEVICE_OWNER' | 'PROFILE_OWNER' | null;
  inLostMode?: boolean;
  /** When provider-reported facts were last verified. */
  capabilitiesAt?: Date | null;
};

/** Facts older than this must be refreshed (DeviceInformation / provider sync) before a high-impact command is offered. */
export const CAPABILITY_MAX_AGE_MS = 24 * 3600_000;

const VERIFIED_STATES: EnrollmentState[] = ['OWNER_VERIFIED', 'POLICY_PENDING', 'POLICY_VERIFIED'];

export function fullControl(facts: DeviceFacts): boolean {
  if (facts.platform === 'ANDROID') return facts.ownership === 'COMPANY' && facts.androidManagementMode === 'DEVICE_OWNER';
  return facts.ownership === 'COMPANY' && facts.isSupervised;
}

export function evaluateCapability(command: string, facts: DeviceFacts, now = new Date()): Capability {
  const spec = COMMAND_CATALOG[command];
  if (!spec) return {command, status: 'unsupported', reason: 'Unknown command', risk: 'LOW'};
  const result = (status: CapabilityStatus, reason?: string): Capability => ({command, status, reason, risk: spec.risk});

  if (!spec.platforms.includes(facts.platform)) return result('unsupported', 'Not available on this platform');
  if (facts.status !== 'ACTIVE' && facts.status !== 'NONCOMPLIANT' && facts.status !== 'LOST') return result('device_inactive', 'The device is not enrolled and active');
  // BYOD privacy: nothing that reaches beyond managed/work data is ever offered on a personal device.
  if (facts.ownership === 'PERSONAL' && spec.scope === 'device') return result('blocked_byod', 'Personally owned devices keep full control with their owner. Only work data can be managed.');
  if (spec.scope === 'inventory') return result('available');
  if (!VERIFIED_STATES.includes(facts.enrollmentState)) return result('enrollment_required', 'Management has not been verified for this device yet');
  if (spec.needsFullControl && !fullControl(facts)) {
    return result('enrollment_required', facts.platform === 'ANDROID' ? 'Requires Android fully managed (Device Owner) enrollment' : 'Requires a supervised company-owned device');
  }
  if (spec.needsLostMode && !facts.inLostMode) return result('lost_mode_required', 'Lost Mode must be on first');
  if (spec.scope === 'device' || spec.risk !== 'LOW') {
    const age = facts.capabilitiesAt ? now.getTime() - facts.capabilitiesAt.getTime() : Infinity;
    if (age > CAPABILITY_MAX_AGE_MS) return result('stale', 'Device state is out of date. Refresh the device first.');
  }
  return result('available');
}

export function evaluateAll(facts: DeviceFacts, now = new Date()): Capability[] {
  return Object.keys(COMMAND_CATALOG).map(command => evaluateCapability(command, facts, now));
}

/** The only device fields a personally owned device may report into inventory. Everything else is dropped on ingest. */
export const BYOD_INVENTORY_ALLOWLIST = ['Model', 'ModelName', 'OSVersion', 'BuildVersion', 'ProductName', 'IsSupervised', 'IsMDMLostModeEnabled'] as const;
export const COMPANY_INVENTORY_ALLOWLIST = [...BYOD_INVENTORY_ALLOWLIST, 'SerialNumber', 'UDID', 'DeviceName', 'BatteryLevel', 'IsActivationLockEnabled', 'IsDeviceLocatorServiceEnabled'] as const;

/** Apple QueryResponses fields requested from a device. Personal apps, personal location and browsing data are never queried. */
export function inventoryQueries(ownership: OwnershipType): string[] {
  return [...(ownership === 'PERSONAL' ? BYOD_INVENTORY_ALLOWLIST : COMPANY_INVENTORY_ALLOWLIST)];
}

export function filterInventory(ownership: OwnershipType, raw: Record<string, unknown>): Record<string, unknown> {
  const allowed = new Set<string>(inventoryQueries(ownership));
  return Object.fromEntries(Object.entries(raw).filter(([key]) => allowed.has(key)));
}
