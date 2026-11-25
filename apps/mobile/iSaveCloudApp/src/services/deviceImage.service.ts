// IDRIMS R8.4: authenticated retrieval of a device's representative illustration. The API decides (approved catalog image or generic); this file
// only fetches what the API names, with the signed-in user's token, and keeps the bytes IN MEMORY as a data URI. Nothing is written to the native
// image cache (React Native's Image cache is keyed by URL, not by user, and survives logout), and the memory copy is cleared on logout.
import {apiRequest, getApiBase} from './api';
import {tokenVault} from '../security/tokenVault';

const MAX_ENTRIES = 24;
const ASSET_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/;
const cache = new Map<string, string>(); // assetKey -> data URI

/** Called on logout (and when the session ends): drops every image held in memory. */
export function clearDeviceImageCache(): void {
  cache.clear();
}

function toDataUri(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => (typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('unreadable image')));
    reader.onerror = () => reject(new Error('unreadable image'));
    reader.readAsDataURL(blob);
  });
}

export type DeviceImageResult = {kind: 'generic'} | {kind: 'catalog'; uri: string};

export async function loadDeviceImage(deviceId: string): Promise<DeviceImageResult> {
  const info = await apiRequest<{kind?: string; assetKey?: string}>(`/devices/${encodeURIComponent(deviceId)}/image`);
  if (!info || info.kind === 'generic' || !ASSET_KEY.test(String(info.assetKey))) return {kind: 'generic'};
  const key = String(info.assetKey);
  const hit = cache.get(key);
  if (hit) return {kind: 'catalog', uri: hit};
  const session = await tokenVault.load();
  if (!session?.accessToken) return {kind: 'generic'};
  const response = await fetch(`${getApiBase()}/device-catalog/assets/${key}`, {headers: {Authorization: `Bearer ${session.accessToken}`}});
  if (!response.ok) return {kind: 'generic'};
  const uri = await toDataUri(await response.blob());
  if (!/^data:image\/webp;base64,/.test(uri)) return {kind: 'generic'};
  if (cache.size >= MAX_ENTRIES) cache.delete(String(cache.keys().next().value));
  cache.set(key, uri);
  return {kind: 'catalog', uri};
}
