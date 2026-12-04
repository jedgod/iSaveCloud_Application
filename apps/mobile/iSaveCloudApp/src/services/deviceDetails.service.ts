// Per-device panels that the web "More" menu has: details, rename, activity log, command history and the two safe settings. Same endpoints as the web;
// the server enforces ownership, so a device that is not yours answers 404. Reset/wipe protection toggles are deliberately absent: the server refuses them
// without a verified managed-device policy.
import {apiRequest} from './api';

export type DeviceCommandRow = {id: string; command: string; status: string; reason?: string; issuedAt: string; acknowledgedAt?: string; completedAt?: string; failedAt?: string; failureReason?: string};
export type DeviceBackupRow = {id: string; createdAt?: string; status?: string; sizeBytes?: number | string};
export type DeviceDetails = {
  id: string;
  name: string;
  type?: string;
  brand?: string;
  model?: string;
  modelNumber?: string;
  osFamily?: string;
  osVersion?: string;
  storageCapacity?: string;
  color?: string;
  serialNumber?: string;
  imei?: string;
  secureDeviceId?: string;
  trustStatus?: string;
  status?: string;
  lastSyncAt?: string;
  createdAt?: string;
  storageUsedGb?: number;
  storageTotalGb?: number;
  remoteLockEnabled?: boolean;
  monitoringEnabled?: boolean;
  registrationSource?: string;
  registrationMetadata?: {registrationStatus?: string; ownershipScore?: number | null; ownershipType?: string | null; purchaseDate?: string | null; purchaseCountry?: string | null; carrier?: string | null; serialNumberMasked?: string | null; imei1Masked?: string | null; ownershipVerifiedAt?: string | null};
  commands?: DeviceCommandRow[];
  backups?: DeviceBackupRow[];
  // which identifiers are on record (values only ever masked) and where they came from; appCannotRead = Android 10+ (the app itself cannot read them)
  identifiers?: {serial: IdentifierState; imei: IdentifierState; imei2: IdentifierState; appCannotRead: boolean};
};
export type IdentifierState = {recorded: boolean; masked: string | null; source: string | null; enteredAt: string | null};
export type DeviceAuditEntry = {id: string; action: string; severity?: string; createdAt: string};
export type SafeSettings = {remoteLockEnabled?: boolean; monitoringEnabled?: boolean};

const base = (deviceId: string) => `/devices/${encodeURIComponent(deviceId)}`;

export const loadDeviceDetails = (deviceId: string) => apiRequest<DeviceDetails>(`${base(deviceId)}/details`);
/** A proof code the owner can show a buyer or the police; the server keeps a record of every code it issues. */
export const generateOwnershipProof = (deviceId: string) => apiRequest<{proofCode: string}>(`${base(deviceId)}/ownership-proof`, {method: 'POST', body: {}});
export const loadDeviceActivity = (deviceId: string) => apiRequest<DeviceAuditEntry[]>(`${base(deviceId)}/activity-log`);
/** Records a serial number / IMEI the owner read off the phone. Server rules: owner only, recent MFA, encrypted, WRITE-ONCE, one device per account. Returns the updated device. */
export const recordDeviceIdentifiers = (deviceId: string, input: {serialNumber?: string; imei?: string; imei2?: string}) =>
  apiRequest<DeviceDetails>(`${base(deviceId)}/identifiers`, {method: 'PATCH', body: input});
export const renameDevice = (deviceId: string, name: string) => apiRequest<DeviceDetails>(`${base(deviceId)}/rename`, {method: 'PATCH', body: {name: name.trim()}});
export const updateDeviceSettings = (deviceId: string, settings: SafeSettings) => apiRequest<DeviceDetails>(`${base(deviceId)}/settings`, {method: 'PATCH', body: settings});

/** "DEVICE_RENAMED" -> "Device renamed". */
export function humanizeAction(value: string): string {
  const text = String(value || '').replace(/_/g, ' ').trim().toLowerCase();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '';
}

export function formatWhen(value?: string): string {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}
