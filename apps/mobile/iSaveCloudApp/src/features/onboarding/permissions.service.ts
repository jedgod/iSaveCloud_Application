import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';

export type PermissionResult = {granted: boolean; canAskAgain: boolean};

export async function requestLocationPermission(): Promise<PermissionResult> {
  const result = await Location.requestForegroundPermissionsAsync();
  return {granted: result.granted, canAskAgain: result.canAskAgain};
}

export async function requestNotificationPermission(): Promise<PermissionResult> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return {granted: true, canAskAgain: current.canAskAgain};

  const requested = await Notifications.requestPermissionsAsync({
    ios: {allowAlert: true, allowBadge: true, allowSound: true},
  });

  return {granted: requested.granted, canAskAgain: requested.canAskAgain};
}
