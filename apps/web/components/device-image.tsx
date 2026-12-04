'use client';

// IDRIMS R8.4: a representative illustration for a device the signed-in user owns. The server decides what to show (an approved catalog image for the
// model, or a generic illustration); this component never builds a URL from anything but the server's answer and an allow-listed key pattern.
// Catalog bytes are served `private, no-store`, so nothing is cached in the browser after the session ends. It is an illustration, not proof of ownership.
import {useEffect, useState} from 'react';

const CATEGORIES = ['android', 'iphone', 'tablet', 'laptop', 'desktop'];
const ASSET_KEY = /^[a-zA-Z0-9_-]+\.(png|webp|jpg|svg)$/;

export function DeviceImage({deviceId, category = 'unknown', className = 'h-24 w-24 object-contain', alt = 'Representative device illustration'}: {deviceId: string; category?: string; className?: string; alt?: string}) {
  const safe = CATEGORIES.includes(category) ? category : 'unknown';
  const fallback = `/device-assets/${safe}.svg`;
  const [result, setResult] = useState<{id: string; url: string} | null>(null);
  useEffect(() => {
    if (!deviceId) return;
    const controller = new AbortController();
    fetch(`/api/devices/${encodeURIComponent(deviceId)}/image`, {signal: controller.signal, credentials: 'same-origin', cache: 'no-store'})
      .then(response => { if (!response.ok) throw new Error(); return response.json(); })
      .then(value => {
        if (ASSET_KEY.test(value.assetKey)) setResult({id: deviceId, url: value.kind === 'generic' ? `/device-assets/${value.assetKey}` : `/api/device-catalog/assets/${value.assetKey}`});
      })
      .catch(() => {});
    return () => controller.abort();
  }, [deviceId]);
  // eslint-disable-next-line @next/next/no-img-element
  return <img className={className} src={result?.id === deviceId ? result.url : fallback} alt={alt} onError={event => { if (event.currentTarget.getAttribute('src') !== fallback) event.currentTarget.src = fallback; }} />;
}

/** First guess at the generic illustration from what the list already knows; the server's answer replaces it. */
export function deviceCategory(type?: string | null, osFamily?: string | null): string {
  const t = String(type || '').toLowerCase();
  const os = String(osFamily || '').toLowerCase();
  if (t === 'tablet') return 'tablet';
  if (t === 'laptop') return 'laptop';
  if (t === 'desktop' || t === 'computer') return 'desktop';
  if (/ios|iphone/.test(os)) return 'iphone';
  return /android/.test(os) || t === 'phone' ? 'android' : 'unknown';
}
