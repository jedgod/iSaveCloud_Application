// IDRIMS R8.4: owner-submitted device photos. The server re-encodes every upload to a sanitized WebP copy (metadata removed); the phone never keeps the
// copies on disk: thumbnails are fetched with the signed-in user's token into memory as data URIs and dropped when the screen closes. These are the
// owner's own photos of the device, not original forensic evidence and not proof of ownership.
import {apiRequest, getApiBase} from './api';
import {ApiError} from './api-errors';
import {tokenVault} from '../security/tokenVault';

export type DevicePhoto = {id: string; sha256: string; created_at: string};

const MAX_BASE64 = 6990508; // the server's ceiling for the base64 text (about 5 MiB of image)

export const listDevicePhotos = (deviceId: string) => apiRequest<DevicePhoto[]>(`/devices/${encodeURIComponent(deviceId)}/photos`);

export function uploadDevicePhoto(deviceId: string, base64: string) {
  if (!base64 || base64.length > MAX_BASE64) throw new ApiError('That photo is too large. Choose a smaller one.', 413, 'PAYLOAD_TOO_LARGE');
  return apiRequest<{id: string}>(`/devices/${encodeURIComponent(deviceId)}/photos`, {method: 'POST', body: {base64, consent: true}});
}

export const deleteDevicePhoto = (deviceId: string, photoId: string) => apiRequest<unknown>(`/devices/${encodeURIComponent(deviceId)}/photos/${encodeURIComponent(photoId)}`, {method: 'DELETE'});

function toDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('unreadable image')));
    reader.onerror = () => reject(new Error('unreadable image'));
    reader.readAsDataURL(blob);
  });
}

/** One photo as a data URI, in memory only. */
export async function loadDevicePhoto(deviceId: string, photoId: string): Promise<string | null> {
  const session = await tokenVault.load();
  if (!session?.accessToken) return null;
  const response = await fetch(`${getApiBase()}/devices/${encodeURIComponent(deviceId)}/photos/${encodeURIComponent(photoId)}`, {headers: {Authorization: `Bearer ${session.accessToken}`}});
  if (!response.ok) return null;
  const uri = await toDataUri(await response.blob());
  return /^data:image\/webp;base64,/.test(uri) ? uri : null;
}

/** What the person should read when the server refuses, in plain words (never a raw server message). */
export function photoErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'PHOTO_QUOTA_EXCEEDED') return 'This device already has the maximum number of photos. Delete one to add another.';
    if (error.code === 'EVIDENCE_HOLD') return 'A recovery case or ownership dispute is open for this device, so its photos are kept as potential evidence and cannot be deleted now.';
    if (error.code === 'MALWARE_DETECTED') return 'That file was rejected by the security scan.';
    if (error.code === 'INVALID_IMAGE' || error.code === 'INVALID_IMAGE_FORMAT' || error.code === 'INVALID_UPLOAD') return 'That file is not a usable photo. Use a JPEG, PNG or WebP image.';
    if (error.status === 413) return 'That photo is too large. Choose a smaller one.';
    if (error.status === 429) return 'Too many uploads. Try again in a minute.';
    if (error.status === 404) return 'That device or photo no longer exists.';
  }
  return error instanceof Error && error.message ? error.message : 'The request could not be completed.';
}
