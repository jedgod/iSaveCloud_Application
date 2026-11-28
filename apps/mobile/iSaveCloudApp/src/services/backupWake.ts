import {Platform} from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as TaskManager from 'expo-task-manager';
import {Notifications} from '../notifications/expoNotifications';
import {getOfflineDeviceId} from '../offline/syncQueue';
import {apiRequest} from './api';
import {pollDeviceCommandsOnce} from './deviceCommandAgent';

/**
 * Wake-up by push. The server sends a data-only Firebase message that carries nothing but "check in". When it arrives, even with the app closed, this task asks the API for the phone's
 * pending commands over the phone's own authenticated connection and runs them (a desktop or scheduled backup), exactly as the foreground poll would. A forged push can therefore only
 * make the phone ask; it cannot make it do anything.
 *
 * The task must be defined when the JS bundle loads (it is imported from index.js), because Android starts the bundle headless to deliver the message.
 */
export const WAKE_TASK = 'isavecloud-backup-wake';
const TOKEN_KEY = 'isavecloud.push-token-sent.v1';

TaskManager.defineTask(WAKE_TASK, async ({error}: {error?: unknown}) => {
  if (error) return;
  try {
    await pollDeviceCommandsOnce({waitForBackups: true});
  } catch {
    // nothing to do: the next wake-up or the next time the app is opened picks it up
  }
});

/**
 * Registers the wake-up task and uploads this phone's Firebase token to the API so the desktop (and the schedule) can wake it. Safe to call on every sign-in: the token is only
 * re-sent when it changed. Does nothing off Android or where push is not available in the build.
 */
export async function registerPushWake(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await Notifications.registerTaskAsync(WAKE_TASK);
    const deviceId = await getOfflineDeviceId();
    if (!deviceId) return;
    const token = (await Notifications.getDevicePushTokenAsync()).data;
    if (typeof token !== 'string' || token.length < 20) return;
    const marker = `${deviceId}:${token}`;
    if ((await SecureStore.getItemAsync(TOKEN_KEY)) === marker) return;
    await apiRequest('/device-agent/push-token', {method: 'PUT', body: {deviceId, token, platform: 'android'}});
    await SecureStore.setItemAsync(TOKEN_KEY, marker);
  } catch {
    // push is an optimisation: without it the phone still picks commands up whenever the app is open
  }
}
