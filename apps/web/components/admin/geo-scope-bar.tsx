'use client';

import {Globe} from 'lucide-react';
import {useEffect, useState} from 'react';
import {mapHref, type GeoScope} from '@/lib/geo-scope';

// Shown on Admin pages that honour the map's geographic filter.
export default function GeoScopeBar({scope, page}: {scope: GeoScope; label?: string; page: string}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) return null;
  if (!scope.countryCode && !scope.regionCode) return null;
  let label = scope.regionCode.replace(/_/g, ' ').toLowerCase();
  try {
    if (scope.countryCode) label = new Intl.DisplayNames(['en'], {type: 'region'}).of(scope.countryCode) || scope.countryCode;
  } catch {
    label = scope.countryCode;
  }
  return (
    <div role="status" style={{display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', padding: '9px 14px', marginBottom: 12, border: '1px solid #cfe0fb', background: '#eef5ff', borderRadius: 8, color: '#2b4a7d', fontSize: 13}}>
      <Globe size={16} />
      <span>
        Showing {page} for <b>{label}</b> by account registration country. Policies and plan definitions apply globally.
      </span>
      <a href={mapHref(scope)} style={{color: '#0a56c2', fontWeight: 600}}>View on Map</a>
      <a href={window.location.pathname} style={{color: '#0a56c2', fontWeight: 600, marginLeft: 'auto'}}>Clear filter</a>
    </div>
  );
}
