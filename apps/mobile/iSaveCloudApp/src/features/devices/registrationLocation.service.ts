// R8.3 registration location, phone side. The phone reports its OWN GPS fix, only after the person consents, and the request is signed with the
// phone's hardware key when it has one (see security/deviceKey.ts: this path is signed). Registration never depends on any of it: a denied
// permission, a timeout or a mock-location fix just means no registration location is recorded, and the person is told so.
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

export async function recordRegistrationLocation(deviceId: string, method: RegistrationLocationMethod): Promise<RegistrationLocationOutcome> {
  try {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (permission.status !== 'granted') {
      return {recorded: false, message: 'Location permission was not granted. The device stays registered without a registration location.'};
    }
    const position = await withTimeout(Location.getCurrentPositionAsync({accuracy: Location.Accuracy.High}), 20000);
    // A mocked fix is somebody's claim, not the phone's position. Never record it as one.
    if ((position as {mocked?: boolean}).mocked === true) {
      return {recorded: false, message: 'This phone is reporting a mock location, so no registration location was recorded.'};
    }
    const accuracy = position.coords.accuracy;
    await apiRequest('/devices/registration-location', {
      method: 'POST',
      body: {
        deviceId,
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        ...(typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy >= 0 ? {accuracy} : {}),
        capturedAt: new Date(position.timestamp).toISOString(),
        source: 'DEVICE_GPS',
        method,
        consent: {granted: true, version: REGISTRATION_CONSENT_VERSION},
      },
    });
    return {recorded: true, message: 'Registration location recorded.'};
  } catch (error) {
    const text = error instanceof Error ? error.message : 'unknown error';
    if (/already has a registration location|REGISTRATION_LOCATION_EXISTS/i.test(text)) {
      return {recorded: true, message: 'This device already has a registration location. It is never replaced.'};
    }
    if (text === 'timeout') return {recorded: false, message: 'The phone could not get a location in time, so none was recorded.'};
    return {recorded: false, message: `Registration location not recorded: ${text}`};
  }
}

/**
 * Opens from the QR code on the web registration page (isavecloud://register-location?deviceId=...). The QR only names the device; this phone
 * must BE that registered device (the id it already holds), asks for consent, then records its own fix.
 */
export function startRegistrationLocationLinkHandler(): () => void {
  const handle = async (url: string | null) => {
    if (!url) return;
    const match = /^isavecloud:\/\/register-location\?(.*)$/i.exec(url);
    if (!match) return;
    const deviceId = new URLSearchParams(match[1]).get('deviceId') || '';
    if (!deviceId) return;
    const mine = await thisDeviceId().catch(() => '');
    if (!mine || mine !== deviceId) {
      Alert.alert('Different device', 'This phone is not the registered device named in the QR code. Scan the code with the phone you registered.');
      return;
    }
    Alert.alert('Registration location', REGISTRATION_CONSENT_TEXT, [
      {text: 'Not now', style: 'cancel'},
      {text: 'Allow', onPress: () => { void recordRegistrationLocation(deviceId, 'QR').then(result => Alert.alert('Registration location', result.message)); }},
    ]);
  };
  void Linking.getInitialURL().then(handle).catch(() => undefined);
  const subscription = Linking.addEventListener('url', event => void handle(event.url));
  return () => subscription.remove();
}
