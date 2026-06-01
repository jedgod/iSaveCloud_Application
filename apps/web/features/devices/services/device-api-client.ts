import {
  buildLiveApiUrl,
  buildLiveEventStreamUrl,
  getCurrentUserId,
  getLiveApiBaseUrl,
  liveRequest,
} from '@/lib/live-api-client';

export const getDeviceApiBaseUrl = getLiveApiBaseUrl;
export const buildDeviceApiUrl = buildLiveApiUrl;
export const deviceRequest = liveRequest;
export const buildDeviceEventStreamUrl = buildLiveEventStreamUrl;
export { getCurrentUserId };
