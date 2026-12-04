import * as Application from 'expo-application';
import * as Battery from 'expo-battery';
import * as Crypto from 'expo-crypto';
import * as Device from 'expo-device';
import {Paths} from 'expo-file-system';
import * as Localization from 'expo-localization';
import * as Network from 'expo-network';
import {Notifications} from '../../notifications/expoNotifications';
import {Platform} from 'react-native';

import {requireBiometric} from '../../security/biometric';
import {getInstallationIdentity} from '../../security/deviceIdentity';
import {apiRequest, getApiBase} from '../../services/api';
import {currentMobilePlatform, webMobileDetails} from '../../services/devicePlatform';
import {createIdempotencyKey} from '../../services/idempotency';
import {appendNativeFile, sendAuthenticatedNativeMultipart} from '../../services/multipart';
import type {OwnershipDocumentDraft} from './receipt.types';

export type DeviceRegistrationPayload = {
  brand: string;
  color: string;
  deviceImageUrl?: string;
  deviceName: string;
  deviceType: string;
  esn: string;
  imei: string;
  imei2: string;
  model: string;
  modelNumber?: string;
  osFamily: string;
  osVersion: string;
  registrationSource: string;
  serialNumber: string;
  storageCapacity: string;
  vendorIdentifier?: string;
  manufacturer?: string;
  installationId?: string;
  apiLevel?: number;
  appIdentifier?: string;
  appVersion?: string;
  buildNumber?: string;
  language?: string;
  region?: string;
  timeZone?: string;
  deviceFingerprint?: string;
  detectedAt?: string;
  batteryLevel?: number;
  batteryState?: string;
  isCharging?: boolean;
  totalStorageBytes?: number;
  availableStorageBytes?: number;
  networkType?: string;
  isInternetConnected?: boolean;
  notificationsEnabled?: boolean;
  pushToken?: string;
  eid: string;
  iccid: string;
  carrier: string;
  purchaseDate: string;
  purchaseCountry: string;
  purchasedCapacity: string;
  appleCare: string;
  purchasePrice: string;
  notes: string;
  receiptUrl: string;
  invoiceUrl: string;
  warrantyCardUrl: string;
  devicePhotoUrl: string;
  deviceBoxPhotoUrl: string;
  ownershipConfirmed: boolean;
  ownershipDocuments: OwnershipDocumentDraft[];
};

export type RegisteredDevice = {
  id: string;
  name?: string;
  deviceName?: string;
  deviceType?: string;
  type?: string;
  brand?: string;
  model?: string;
  osFamily?: string;
  osVersion?: string;
  registrationSource?: string;
  trustStatus?: string;
  status?: string;
  uniqueDeviceId?: string;
  registrationStatus?: string;
  registeredAt?: string;
  createdAt?: string;
};

export async function getDevices(token: string) {
  const data = await apiRequest<RegisteredDevice[] | {devices: RegisteredDevice[]}>('/devices', {token});
  return Array.isArray(data) ? data : data.devices || [];
}

export async function lookupDevice(
  token: string,
  payload: Partial<DeviceRegistrationPayload>,
): Promise<{device?: {brand?: string; model?: string; imageUrl?: string}; imageUrl?: string; matched: boolean}> {
  return apiRequest('/devices/lookup', {
    body: {
      brand: payload.brand,
      deviceType: payload.deviceType,
      imei: payload.imei,
      model: payload.model,
      modelNumber: payload.modelNumber,
      osFamily: payload.osFamily,
    },
    method: 'POST',
    token,
  });
}

export async function registerDevice(token: string, payload: DeviceRegistrationPayload): Promise<RegisteredDevice> {
  const {installationId} = await getInstallationIdentity();
  const formData = new FormData();
  formData.append('metadata', JSON.stringify({
    ...payload,
    installationId: payload.installationId || installationId,
    // On web (e.g. Safari on an iPhone) Platform.OS is 'web'; report the phone's OS read from the browser instead.
    osFamily: currentMobilePlatform() === 'ios' ? 'iOS' : 'Android',
    platform: currentMobilePlatform() ?? Platform.OS,
  }));

  const proofFiles: Array<[string, string]> = [
    ['receipt', payload.receiptUrl],
    ['invoice', payload.invoiceUrl],
    ['warranty', payload.warrantyCardUrl],
    ['devicePhoto', payload.devicePhotoUrl],
    ['deviceBoxPhoto', payload.deviceBoxPhotoUrl],
  ];
  for (const [field, uri] of proofFiles) {
    if (!uri) continue;
    const document = payload.ownershipDocuments.find(item => uriForDocument(item, payload) === uri);
    appendNativeFile(formData, field, {
      name: document?.fileName || uri.split('/').pop() || `${field}.jpg`,
      type: document?.mimeType || 'image/jpeg',
      uri,
    });
  }

  const response = await sendAuthenticatedNativeMultipart(
    `${getApiBase()}/devices/register-mobile`,
    formData,
    token,
    {
      Accept: 'application/json',
      'Idempotency-Key': createIdempotencyKey(`register-device:${installationId}`),
    },
  );
  const result = parseJson(response.body) as RegisteredDevice & {error?: string};
  if (response.status < 200 || response.status >= 300) throw new Error(result.error || 'Unable to register device.');
  return result;
}

function uriForDocument(document: OwnershipDocumentDraft, payload: DeviceRegistrationPayload) {
  if (document.type === 'PURCHASE_RECEIPT') return payload.receiptUrl;
  if (document.type === 'INVOICE') return payload.invoiceUrl;
  if (document.type === 'WARRANTY_CARD') return payload.warrantyCardUrl;
  if (document.type === 'DEVICE_BOX') return payload.deviceBoxPhotoUrl;
  return payload.devicePhotoUrl;
}

function parseJson(value: string): Record<string, unknown> {
  try {
    return JSON.parse(value) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export async function detectCurrentMobileDevice(): Promise<Partial<DeviceRegistrationPayload>> {
  const platform = currentMobilePlatform();
  if (!platform) {
    throw new Error('Device registration is available only on Android and iOS.');
  }
  // Web build on a phone browser: the OS comes from the user agent and native-only details (vendor ID, disk space) are unavailable.
  const web = webMobileDetails();
  const isNative = !web;
  const {installationId} = await getInstallationIdentity();
  const vendorIdentifier = isNative && platform === 'ios' ? (await Application.getIosIdForVendorAsync().catch(() => null)) || undefined : undefined;
  const locale = Localization.getLocales()[0];
  const calendar = Localization.getCalendars()[0];
  const power = await Battery.getPowerStateAsync().catch(() => null);
  const network = await Network.getNetworkStateAsync().catch(() => null);
  const notificationPermissions = await Notifications.getPermissionsAsync().catch(() => null);
  const notificationsEnabled = notificationPermissions?.granted === true;
  const pushToken = notificationsEnabled
    ? await Notifications.getExpoPushTokenAsync().then(result => result.data).catch(() => undefined)
    : undefined;
  const manufacturer = platform === 'ios' ? 'Apple' : Device.manufacturer || undefined;
  const modelIdentifier = Device.modelId || Device.modelName || web?.model || undefined;
  const appIdentifier = Application.applicationId || undefined;
  const fingerprintSource = [platform, installationId, manufacturer, modelIdentifier, appIdentifier].filter(Boolean).join('|');
  const deviceFingerprint = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, fingerprintSource);
  const deviceType = (web ? web.isTablet : Device.deviceType === Device.DeviceType.TABLET) ? 'TABLET' : 'PHONE';
  const appleFallback = deviceType === 'TABLET' ? 'iPad' : 'iPhone';
  // expo-file-system's Paths getters throw on web (no native module).
  const diskSpace = (read: () => number) => { try { return isNative ? read() : undefined; } catch { return undefined; } };

  return {
    apiLevel: platform === 'android' && isNative ? Device.platformApiLevel || undefined : undefined,
    appIdentifier,
    appVersion: Application.nativeApplicationVersion || undefined,
    availableStorageBytes: diskSpace(() => Paths.availableDiskSpace),
    batteryLevel: power && power.batteryLevel >= 0 ? power.batteryLevel : undefined,
    batteryState: power ? String(power.batteryState) : undefined,
    brand: platform === 'ios' ? 'Apple' : Device.brand || undefined,
    buildNumber: Application.nativeBuildVersion || undefined,
    detectedAt: new Date().toISOString(),
    deviceFingerprint,
    deviceImageUrl: '/devices/generic-phone.svg',
    deviceName: Device.deviceName || web?.model || appleFallback,
    deviceType,
    installationId: installationId || undefined,
    isCharging: power ? power.batteryState === Battery.BatteryState.CHARGING || power.batteryState === Battery.BatteryState.FULL : undefined,
    isInternetConnected: network?.isInternetReachable ?? network?.isConnected ?? undefined,
    language: locale?.languageTag,
    manufacturer,
    model: Device.modelName || web?.model || appleFallback,
    modelNumber: modelIdentifier,
    networkType: network?.type ? String(network.type) : undefined,
    notificationsEnabled,
    osFamily: platform === 'ios' ? 'iOS' : 'Android',
    osVersion: (isNative ? Device.osVersion || String(Platform.Version) : web?.osVersion) || undefined,
    pushToken,
    region: locale?.regionCode || undefined,
    registrationSource: 'mobile_auto_manual',
    timeZone: calendar?.timeZone || undefined,
    totalStorageBytes: diskSpace(() => Paths.totalDiskSpace),
    vendorIdentifier,
  };
}

export async function detectIosDevice(): Promise<Partial<DeviceRegistrationPayload>> {
  return detectCurrentMobileDevice();
}

export function buildMobileAutoPayload(): Partial<DeviceRegistrationPayload> {
  const web = webMobileDetails();
  const ios = currentMobilePlatform() === 'ios';
  return {
    brand: ios ? 'Apple' : Device.brand || '',
    deviceImageUrl: '/devices/generic-phone.svg',
    deviceName: Device.deviceName || web?.model || `${ios ? 'iPhone' : 'Android'} Device`,
    deviceType: (web ? web.isTablet : Device.deviceType === Device.DeviceType.TABLET) ? 'TABLET' : 'PHONE',
    model: Device.modelName || web?.model || '',
    modelNumber: Device.modelId || undefined,
    osFamily: ios ? 'iOS' : 'Android',
    osVersion: (web ? web.osVersion : Device.osVersion || String(Platform.Version)) || '',
    registrationSource: 'mobile_auto',
  };
}

export function createDefaultDevicePayload(): DeviceRegistrationPayload {
  return {
    appleCare: '', brand: '', carrier: '', color: '', deviceImageUrl: '/devices/generic-phone.svg',
    deviceBoxPhotoUrl: '', deviceName: 'My Device', devicePhotoUrl: '', deviceType: 'PHONE', eid: '', esn: '', iccid: '', imei: '',
    imei2: '', invoiceUrl: '', model: '', modelNumber: '', notes: '', osFamily: '', osVersion: '',
    ownershipConfirmed: false, ownershipDocuments: [], purchaseCountry: '', purchaseDate: '', purchasePrice: '', purchasedCapacity: '',
    receiptUrl: '', registrationSource: 'manual', serialNumber: '', storageCapacity: '', warrantyCardUrl: '',
  };
}

export async function locateDevice(token: string, deviceId: string, currentDeviceId: string): Promise<{message?: string}> {
  await requireBiometric('Confirm device location request');
  return apiRequest(`/devices/${deviceId}/locate`, {
    body: {accuracyMode: 'HIGH', currentDeviceId, reason: 'Mobile app requested remote location'},
    method: 'POST', token, idempotencyKey: createIdempotencyKey(`locate:${deviceId}`),
  });
}

export async function issueDeviceCommand(token: string, deviceId: string, command: string, currentDeviceId: string): Promise<{id?: string; command?: string; status?: string}> {
  await requireBiometric(`Confirm ${command.toLowerCase().replace(/_/g, ' ')}`);
  const normalized = command.toUpperCase();
  const mdmType = ['LOCK_DEVICE','REMOTE_LOCK','REMOTE_LOCK_DEVICE','LOCK'].includes(normalized) ? 'DeviceLock'
    : ['LOST_MODE','ENABLE_LOST_MODE'].includes(normalized) ? 'EnableLostMode'
      : ['STOP_LOST_MODE','DISABLE_LOST_MODE'].includes(normalized) ? 'DisableLostMode' : null;
  if (mdmType) {
    const found = await apiRequest<{devices:Array<{id:string;legacyDeviceId?:string}>}>(`/mdm/devices?legacyDeviceId=${encodeURIComponent(deviceId)}`, {method:'GET', token});
    const managed = found.devices?.find(item => item.legacyDeviceId === deviceId);
    if (!managed) throw new Error('This device is not linked to the tenant MDM command center. Enroll it in Android Enterprise or supervised Apple MDM first.');
    return apiRequest('/mdm/commands', {
      body:{deviceId:managed.id,type:mdmType,...(mdmType==='EnableLostMode'?{params:{message:'This device has been reported lost.'}}:{}),currentDeviceId},
      method:'POST', token, idempotencyKey:createIdempotencyKey(`tenant-mdm:${deviceId}:${mdmType}`),
    });
  }
  return apiRequest(`/devices/${deviceId}/commands`, {
    body: {command, commandType: command, currentDeviceId, reason: 'Mobile app device action'}, method: 'POST', token,
    idempotencyKey: createIdempotencyKey(`command:${deviceId}:${command}`),
  });
}

export async function storePhoneData(token: string, deviceId: string, currentDeviceId: string): Promise<{ok?: boolean; storageEvent?: unknown}> {
  await requireBiometric('Confirm protected phone data storage');
  return apiRequest(`/mobile/devices/${deviceId}/store-data`, {
    body: {currentDeviceId, dataType: 'MOBILE_STATUS_SNAPSHOT', sizeBytes: 0, metadata: {source: 'iSaveCloud Mobile', requestedAt: new Date().toISOString()}},
    method: 'POST', token, idempotencyKey: createIdempotencyKey(`store-data:${deviceId}`),
  });
}

export async function reportDeviceSecurityEvent(token: string, deviceId: string, eventType: string, metadata: Record<string, unknown> = {}): Promise<{ok?: boolean; event?: unknown}> {
  return apiRequest('/device-agent/security-event', {
    body: {deviceId, eventType, metadata}, method: 'POST', token,
    idempotencyKey: createIdempotencyKey(`security-event:${deviceId}:${eventType}`),
  });
}
