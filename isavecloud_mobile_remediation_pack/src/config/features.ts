import {env} from './env';
export const features={backup:env.EXPO_PUBLIC_ENABLE_BACKUP,billing:env.EXPO_PUBLIC_ENABLE_BILLING,backgroundLocation:env.EXPO_PUBLIC_ENABLE_BACKGROUND_LOCATION} as const;
export function requireFeature(k:keyof typeof features){if(!features[k]) throw new Error(`${k} is not enabled for this release.`)}
