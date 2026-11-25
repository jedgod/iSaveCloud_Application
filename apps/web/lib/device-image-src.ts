// Where a device picture may come from in the browser. An image is shown only from: a local object URL this page created (an image the person just chose),
// an allow-listed data:image URL, or one of the app's own bundled generic illustrations. Any other value, in particular an external URL a server or a
// lookup returned, falls back to the bundled illustration, so the page never makes a request to a host chosen by someone else.
const BUNDLED = /^\/(?:devices\/generic-(?:phone|computer)\.svg|device-assets\/(?:android|iphone|tablet|laptop|desktop|unknown)\.svg)$/;
const LOCAL_DATA = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export const GENERIC_PHONE_IMAGE = '/devices/generic-phone.svg';

export function safeDeviceImageSrc(value: string | null | undefined, fallback: string = GENERIC_PHONE_IMAGE): string {
  const text = String(value ?? '').trim();
  if (!text) return fallback;
  if (BUNDLED.test(text)) return text;
  if (text.startsWith('blob:') && !/\s/.test(text)) return text;
  if (text.length <= 2_000_000 && LOCAL_DATA.test(text)) return text;
  return fallback;
}
