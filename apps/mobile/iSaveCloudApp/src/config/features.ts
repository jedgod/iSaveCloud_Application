import {env} from './env';
export const features={backgroundLocation:env.backgroundLocation,backup:env.backup,billing:env.billing} as const;
export function requireFeature(feature:keyof typeof features){if(!features[feature])throw new Error(`${feature} is unavailable in this release.`)}
