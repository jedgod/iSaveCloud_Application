import {Platform} from 'react-native';

export type MobilePlatform = 'ios' | 'android';

type WebDetails = {platform: MobilePlatform; isTablet: boolean; model: string; osVersion?: string};

/**
 * Details of the phone or tablet running the Expo web build (e.g. Safari on an iPhone opening the LAN dev server), read from the
 * user agent. Returns null on native or on desktop browsers. iPadOS 13+ Safari reports itself as a Mac, so a Mac with a touch
 * screen is treated as an iPad.
 */
export function webMobileDetails(): WebDetails | null {
  if (Platform.OS !== 'web' || typeof navigator === 'undefined') return null;
  const ua = String(navigator.userAgent || '');
  const touchMac = /Macintosh/.test(ua) && Number(navigator.maxTouchPoints || 0) > 1;
  const apple = /iPhone|iPad|iPod/.exec(ua)?.[0] || (touchMac ? 'iPad' : '');
  if (apple) {
    const version = /OS (\d+)[_.](\d+)(?:[_.](\d+))?/.exec(ua) || /Version\/(\d+)\.(\d+)(?:\.(\d+))?/.exec(ua);
    return {
      platform: 'ios',
      isTablet: apple === 'iPad',
      model: apple === 'iPod' ? 'iPod touch' : apple,
      osVersion: version ? version.slice(1).filter(Boolean).join('.') : undefined,
    };
  }
  if (/Android/.test(ua)) {
    const model = /Android [\d.]+; (?:[a-z]{2}[-_][a-z]{2}; )?([^;)]+?)(?: Build\/[^;)]*)?[;)]/i.exec(ua)?.[1]?.trim();
    return {
      platform: 'android',
      isTablet: !/Mobile/.test(ua),
      model: model && model !== 'K' ? model : 'Android device',
      osVersion: /Android ([\d.]+)/.exec(ua)?.[1],
    };
  }
  return null;
}

/** The mobile platform this app runs on: the native OS, or on web the phone/tablet OS of the browser. Null for desktop web. */
export function currentMobilePlatform(): MobilePlatform | null {
  if (Platform.OS === 'ios' || Platform.OS === 'android') return Platform.OS;
  return webMobileDetails()?.platform ?? null;
}
