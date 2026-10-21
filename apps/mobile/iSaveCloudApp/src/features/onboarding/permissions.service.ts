import * as Location from 'expo-location';
import {isNotificationsAvailable, Notifications} from '../../notifications/expoNotifications';

// `unavailable` means this build cannot show notifications at all (e.g. Expo Go),
// which is different from the user denying the permission.
export type PermissionResult = {granted: boolean; canAskAgain: boolean; unavailable?: boolean};

export async function requestLocationPermission(): Promise<PermissionResult> {
  const result = await Location.requestForegroundPermissionsAsync();
  return {granted: result.granted, canAskAgain: result.canAskAgain};
}

export async function requestNotificationPermission(): Promise<PermissionResult> {
  if (!isNotificationsAvailable()) return {granted: false, canAskAgain: false, unavailable: true};

  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return {granted: true, canAskAgain: current.canAskAgain};

  const requested = await Notifications.requestPermissionsAsync({
    ios: {allowAlert: true, allowBadge: true, allowSound: true},
  });

  return {granted: requested.granted, canAskAgain: requested.canAskAgain};
}
