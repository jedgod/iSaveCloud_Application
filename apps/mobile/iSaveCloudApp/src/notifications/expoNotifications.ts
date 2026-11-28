import Constants, {ExecutionEnvironment} from 'expo-constants';

type NotificationsModule = typeof import('expo-notifications');

let cached: NotificationsModule | null | undefined;

// expo-notifications needs native modules that Expo Go does not ship, so a
// static import crashes the whole app at startup there. Load it on first use
// and fall back to "push unavailable" instead.
function load(): NotificationsModule | null {
  if (cached === undefined) {
    if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
      cached = null;
      return cached;
    }
    try {
      cached = require('expo-notifications') as NotificationsModule;
    } catch {
      cached = null;
    }
  }
  return cached;
}

const unavailable = () => new Error('Push notifications are not available in this build.');

export function isNotificationsAvailable(): boolean {
  return load() !== null;
}

export const Notifications = {
  async getPermissionsAsync() {
    const module = load();
    if (!module) return {granted: false, canAskAgain: false};
    return module.getPermissionsAsync();
  },
  async requestPermissionsAsync(...args: Parameters<NotificationsModule['requestPermissionsAsync']>) {
    const module = load();
    if (!module) return {granted: false, canAskAgain: false};
    return module.requestPermissionsAsync(...args);
  },
  async getExpoPushTokenAsync(...args: Parameters<NotificationsModule['getExpoPushTokenAsync']>) {
    const module = load();
    if (!module) throw unavailable();
    return module.getExpoPushTokenAsync(...args);
  },
  async getDevicePushTokenAsync() {
    const module = load();
    if (!module) throw unavailable();
    return module.getDevicePushTokenAsync();
  },
  async registerTaskAsync(taskName: string) {
    const module = load();
    if (!module) return;
    await module.registerTaskAsync(taskName);
  },
  addNotificationResponseReceivedListener(
    ...args: Parameters<NotificationsModule['addNotificationResponseReceivedListener']>
  ) {
    const module = load();
    if (!module) return {remove: () => undefined};
    return module.addNotificationResponseReceivedListener(...args);
  },
};
