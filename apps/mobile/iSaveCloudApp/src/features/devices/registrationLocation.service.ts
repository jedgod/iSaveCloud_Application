// R8.3 registration location, phone side. The phone reports its OWN GPS fix, only after the person consents. Registration never depends on any of it: a
// denied permission, a timeout or a mock-location fix just means no registration location is recorded, and the person is told so.
//
// Two ways in:
//  * the device's own request (signed with its hardware key when it has one), used at registration and when the QR names THIS phone's own device id
//  * a paired scan: the QR on the web registration screen carries a one-time code. A phone signed in to the same account that scanned it can record its
//    own fix even if it does not hold that device's id (a phone registered through the web, for example). The record says it was a paired scan and is
//    never treated as hardware-verified: the scan proves the account and presence at the screen, not that this phone is the registered device.
import * as Location from 'expo-location';
import {Alert, Linking} from 'react-native';
import {apiRequest} from '../../services/api';
import {thisDeviceId} from '../../security/deviceKey';

// Must match services/registration-location.js on the API. If the consent text changes, bump both.
export const REGISTRATION_CONSENT_VERSION = 'drlot-2026-11';
export const REGISTRATION_CONSENT_TEXT =
  'Record where this phone is when it is registered? It uses this phone’s own GPS once, and is kept with the device (separate from location history) until you delete it or remove the device. You can register without it.';

export type RegistrationLocationMethod = 'AUTO_DETECT' | 'QR' | 'NFC' | 'MANUAL';
export type RegistrationLocationOutcome = {recorded: boolean; message: string};

const withTimeout = <T,>(promise: Promise<T>, ms: number): Promise<T> =>
  Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))]);

type Fix = {latitude: number; longitude: number; accuracy?: number; capturedAt: string};
class CaptureRefused extends Error {}

/** One GPS fix from this phone, or a CaptureRefused with the reason in plain words. */
async function captureFix(): Promise<Fix> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (permission.status !== 'granted') throw new CaptureRefused('Location permission was not granted. The device stays registered without a registration location.');
  const position = await withTimeout(Location.getCurrentPositionAsync({accuracy: Location.Accuracy.High}), 20000);
  // A mocked fix is somebody's claim, not the phone's position. Never record it as one.
  if ((position as {mocked?: boolean}).mocked === true) throw new CaptureRefused('This phone is reporting a mock location, so no registration location was recorded.');
  const accuracy = position.coords.accuracy;
  return {
    latitude: position.coords.latitude,
    longitude: position.coords.longitude,
    ...(typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy >= 0 ? {accuracy} : {}),
    capturedAt: new Date(position.timestamp).toISOString(),
  };
}

function explain(error: unknown): RegistrationLocationOutcome {
  if (error instanceof CaptureRefused) return {recorded: false, message: error.message};
  const text = error instanceof Error ? error.message : 'unknown error';
  if (/already has a registration location|REGISTRATION_LOCATION_EXISTS/i.test(text)) return {recorded: true, message: 'This device already has a registration location. It is never replaced.'};
  if (/PAIRING_INVALID|not valid any more/i.test(text)) return {recorded: false, message: 'This QR code is no longer valid. Show a new one on the registration screen and scan it again.'};
  if (text === 'timeout') return {recorded: false, message: 'The phone could not get a location in time, so none was recorded.'};
  return {recorded: false, message: `Registration location not recorded: ${text}`};
}

/** The device's own request (signed when this phone has a hardware key for it). */
export async function recordRegistrationLocation(deviceId: string, method: RegistrationLocationMethod): Promise<RegistrationLocationOutcome> {
  try {
    const fix = await captureFix();
    await apiRequest('/devices/registration-location', {
      method: 'POST',
      body: {deviceId, ...fix, source: 'DEVICE_GPS', method, consent: {granted: true, version: REGISTRATION_CONSENT_VERSION}},
    });
    return {recorded: true, message: 'Registration location recorded.'};
  } catch (error) {
    return explain(error);
  }
}

/** A paired scan: the one-time code from the registration screen's QR (or NFC tag) stands in for the device's own signature. */
export async function recordPairedRegistrationLocation(deviceId: string, pairingCode: string, method: 'QR' | 'NFC' = 'QR'): Promise<RegistrationLocationOutcome> {
  try {
    const fix = await captureFix();
    // Not a signed path on purpose: the scanning phone proves the account and the code, not that it is this device.
    await apiRequest('/devices/registration-location/paired', {
      method: 'POST',
      // an NFC tag carries only the opaque code: the server resolves which of this account's devices it belongs to
      body: {...(deviceId ? {deviceId} : {}), pairingCode, ...fix, source: 'DEVICE_GPS', method, consent: {granted: true, version: REGISTRATION_CONSENT_VERSION}},
    });
    return {recorded: true, message: 'Registration location recorded from the phone you scanned with.'};
  } catch (error) {
    return explain(error);
  }
}

/** A one-time code and link for the registration screen of a device this account owns (used to write an NFC tag from the phone). */
export async function createRegistrationPairing(deviceId: string, transport: 'QR' | 'NFC' = 'QR'): Promise<{code: string; link: string; expiresAt: string}> {
  return apiRequest('/devices/registration-location/pairing', {method: 'POST', body: {deviceId, transport}});
}

export type RegistrationLink = {deviceId: string; code: string | null};

/** An NFC tag's opaque pairing link (isavecloud://pair?t=...): no device id; the code alone identifies the pairing. */
export function parseNfcPairingLink(url: string | null | undefined): RegistrationLink | null {
  const match = /^isavecloud:\/\/pair\?t=([A-Za-z0-9_-]{20,64})$/.exec(String(url || ''));
  return match && match[1] ? {deviceId: '', code: match[1]} : null;
}

export function parseRegistrationLink(url: string | null | undefined): RegistrationLink | null {
  const match = /^isavecloud:\/\/register-location\?(.*)$/i.exec(String(url || ''));
  if (!match) return null;
  const params = new URLSearchParams(match[1]);
  const deviceId = params.get('deviceId') || '';
  if (!deviceId || deviceId.length > 100) return null;
  const code = params.get('code');
  return {deviceId, code: code && code.length <= 200 ? code : null};
}

/**
 * Handles a registration link (from the QR's camera hand-off or an NFC tag): asks for consent, then records this phone's own fix.
 *  - this phone holds that device's id: its own (signed when enrolled) request, falling back to the code when it has no key yet
 *  - otherwise: only with the one-time code, as a paired scan
 */
export async function handleRegistrationLink(link: RegistrationLink, method: 'QR' | 'NFC' = 'QR'): Promise<void> {
  const mine = await thisDeviceId().catch(() => '');
  const isThisDevice = Boolean(link.deviceId) && Boolean(mine) && mine === link.deviceId;
  if (!isThisDevice && !link.code) {
    Alert.alert('Registration location', 'This QR code does not include a pairing code. Show a new one on the registration screen and scan it again.');
    return;
  }
  Alert.alert('Registration location', REGISTRATION_CONSENT_TEXT, [
    {text: 'Not now', style: 'cancel'},
    {
      text: 'Allow',
      onPress: () => {
        void (async () => {
          let result: RegistrationLocationOutcome;
          if (isThisDevice) {
            result = await recordRegistrationLocation(link.deviceId, 'QR');
            if (!result.recorded && link.code && /Scan the QR code|PAIRING_REQUIRED/i.test(result.message)) result = await recordPairedRegistrationLocation(link.deviceId, link.code, method);
          } else {
            result = await recordPairedRegistrationLocation(link.deviceId, String(link.code), method);
          }
          Alert.alert('Registration location', result.message);
        })();
      },
    },
  ]);
}

export function startRegistrationLocationLinkHandler(): () => void {
  const handle = (url: string | null) => {
    const link = parseRegistrationLink(url);
    if (link) void handleRegistrationLink(link, 'QR');
  };
  void Linking.getInitialURL().then(handle).catch(() => undefined);
  const subscription = Linking.addEventListener('url', event => handle(event.url));
  return () => subscription.remove();
}
