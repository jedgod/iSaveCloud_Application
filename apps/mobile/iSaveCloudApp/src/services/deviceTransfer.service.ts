// R8.5 ownership transfer. The server decides everything (fresh two-step verification, blocks for recovery cases / disputes / legal holds, one-time hashed
// invitation, the recipient re-enrolling the device itself). The phone only asks and explains. The invitation secret is never logged or stored.
import {apiRequest} from './api';
import {ApiError} from './api-errors';

export type DeviceTransfer = {id: string; deviceId?: string; state: string; reason?: string; invitationExpiresAt: string; createdAt: string; enrollmentExpiresAt?: string};
export type StartedTransfer = {transfer: DeviceTransfer; link: string; secret: string; consequences: string[]};

export const OPEN_TRANSFER_STATES = new Set(['PENDING', 'ACCEPTED', 'BLOCKED']);

export const TRANSFER_CONSEQUENCES = [
  'The recipient becomes the owner only after they accept the invitation and enroll this device themselves, holding the device.',
  "Your photos, this device's registration location and its pending commands are removed or revoked. Your backups, files, reports and trusted contacts stay with you.",
  'The device is not erased, but its security key is replaced and it starts as a new, unverified device for the recipient.',
  'A device with an open lost/stolen case, an ownership dispute or a legal hold cannot be transferred.',
  'A completed transfer is not reversed automatically. The invitation expires after 24 hours and can be cancelled before it is completed.',
];

export const RECEIVE_CONSEQUENCES = [
  'You become the owner only after you accept and then enroll the device yourself, with the device in hand.',
  "You will not receive the previous owner's photos, backups, files, location history or recovery reports.",
  'The device starts as a new, unverified device on your account. Location tracking uses a new consent from you.',
  "Accepting uses one of your plan's device slots.",
];

export const listTransfers = (deviceId: string) => apiRequest<DeviceTransfer[]>(`/devices/${encodeURIComponent(deviceId)}/transfers`);

export const startTransfer = (deviceId: string, recipientEmail: string) =>
  apiRequest<StartedTransfer>(`/devices/${encodeURIComponent(deviceId)}/transfers`, {method: 'POST', body: {recipientEmail: recipientEmail.trim(), confirm: true}});

export const cancelTransfer = (id: string) => apiRequest<{transfer: DeviceTransfer}>(`/device-transfers/${encodeURIComponent(id)}/cancel`, {method: 'POST', body: {}});

export const acceptTransfer = (secret: string) => apiRequest<{transfer: DeviceTransfer; next?: string}>('/device-transfers/accept', {method: 'POST', body: {secret}});

export const declineTransfer = (secret: string) => apiRequest<{transfer: DeviceTransfer}>('/device-transfers/decline', {method: 'POST', body: {secret}});

/** The invitation secret from `isavecloud://accept-transfer?secret=...` (or a pasted bare secret). Anything else is rejected without echoing it. */
export function secretFromInvitation(value: string): string | null {
  const text = String(value || '').trim();
  if (!text || text.length > 600) return null;
  const match = text.match(/^isavecloud:\/\/accept-transfer\?(?:.*&)?secret=([A-Za-z0-9_%.-]{20,200})(?:&.*)?$/);
  const candidate = match && match[1] ? decodeURIComponent(match[1]) : text;
  return /^[A-Za-z0-9_-]{20,200}$/.test(candidate) ? candidate : null;
}

export function transferErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.code) {
      case 'MFA_ENROLLMENT_REQUIRED': return 'Two-step verification is off on your account, and it is required to send or receive a device. Turn it on in More → Settings → Security, then try again.';
      case 'MFA_STEP_UP_REQUIRED': return 'Verify your two-step code to continue.';
      case 'TRANSFER_BLOCKED': return 'This device has an open lost/stolen case, an ownership dispute or a legal hold, so it cannot be transferred now.';
      case 'TRANSFER_ALREADY_OPEN': return 'A transfer for this device is already open. Cancel it to start a new one.';
      case 'RECIPIENT_INVALID': return "Enter the recipient's e-mail address (it cannot be your own).";
      case 'RECIPIENT_QUOTA_EXCEEDED': return "The recipient's plan has no free device slot.";
      case 'EMAIL_NOT_VERIFIED': return 'Verify your e-mail address before accepting a device.';
      case 'TRANSFER_NOT_FOUND': return 'This invitation is not valid for this account. It may have expired, been used, or been sent to a different e-mail address.';
      case 'TRANSFER_CLOSED': return 'This transfer is already finished.';
    }
    if (error.status === 429) return 'Too many transfer attempts. Try again later.';
  }
  return error instanceof Error && error.message ? error.message : 'The request could not be completed.';
}
