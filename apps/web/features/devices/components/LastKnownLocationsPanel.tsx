'use client';

import React, {useState, useEffect, useRef} from 'react';
import {MapPin, ChevronDown, ChevronUp} from 'lucide-react';
import {useLastKnownLocations} from '../hooks/useLastKnownLocations';
import type {LastKnownLocation} from '../services/device-location-panel.api';
import {useI18n} from '@/components/i18n-provider';

export function LastKnownLocationsPanel() {
  const {t} = useI18n();
  const {locations, loading} = useLastKnownLocations();
  const [open, setOpen] = useState(false);

  const rows = locations;

  return (
    <div className="flex flex-col overflow-hidden rounded-3xl border border-slate-800 bg-linear-to-b from-[#0a1730] via-[#071426] to-[#06111d] shadow-[0_24px_80px_rgba(0,0,0,0.35)] xl:h-full xl:min-h-0 xl:rounded-xl">
      <div className="flex shrink-0 items-center justify-between border-b border-slate-800/80 px-5 py-4 xl:px-4 xl:py-2">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wide text-cyan-300">
            {t('web.advanced.lastKnownLocations')}
          </p>
          <p className="mt-1 text-sm text-slate-400 xl:mt-0 xl:text-xs">
            {t('web.lastKnownLocationsPanel.liveTrackingFromRegisteredDevices')}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setOpen(prev => !prev)}
          className="inline-flex items-center gap-1 text-sm font-semibold text-blue-400 hover:text-blue-300">
          {open ? t('web.advanced.hideAll') : t('web.activity.viewAll')}
          {open ? (
            <ChevronUp className="h-4 w-4" />
          ) : (
            <ChevronDown className="h-4 w-4" />
          )}
        </button>
      </div>

      <div className="p-4 xl:flex xl:min-h-0 xl:flex-1 xl:flex-col xl:gap-2 xl:p-3">
        <MapPreview locations={rows} />

        {open && (
          <div className="mt-3 flex flex-col overflow-hidden rounded-2xl border border-slate-700 bg-[#071224] xl:mt-0 xl:max-h-[55%] xl:min-h-0 xl:shrink-0 xl:rounded-xl">
            <div className="border-b border-slate-800 px-5 py-3">
              <p className="text-xs font-bold uppercase tracking-wide text-cyan-300">
                {t('web.lastKnownLocationsPanel.deviceLocationList')}
              </p>
              <h3 className="mt-0.5 text-lg font-black text-white">
                {t('web.lastKnownLocationsPanel.allLastKnownLocations')}
              </h3>
            </div>
            <div className="overflow-auto xl:min-h-0">
              {loading ? (
                <div className="p-5 text-sm text-slate-300">
                  {t('web.lastKnownLocationsPanel.loadingLocations')}
                </div>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-900/70 text-xs uppercase tracking-wide text-slate-400">
                    <tr>
                      <th className="px-4 py-3">{t('web.lastKnownLocationsPanel.phoneName')}</th>
                      <th className="px-4 py-3">{t('web.lastKnownLocationsPanel.time')}</th>
                      <th className="px-4 py-3">{t('web.lastKnownLocationsPanel.currentAddressLocation')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(item => (
                      <tr
                        key={item.deviceId}
                        className="border-t border-slate-800/80">
                        <td className="px-4 py-3 font-medium text-white">
                          <span className="inline-flex items-center gap-2.5">
                            <span className="relative inline-flex h-3.5 w-3.5 shrink-0">
                              <span
                                className={`absolute inset-0 animate-ping rounded-full opacity-75 ${pingColor(
                                  item.markerColor,
                                )}`}
                              />
                              <span
                                className={`relative h-3.5 w-3.5 rounded-full border ${dotColor(
                                  item.markerColor,
                                )}`}
                              />
                            </span>
                            {item.deviceName}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-300">
                          {item.time}
                        </td>
                        <td className="px-4 py-3 text-slate-300">
                          <span className="inline-flex items-center gap-2">
                            <MapPin
                              className={`h-4 w-4 ${pinColor(
                                item.markerColor,
                              )}`}
                            />
                            {item.address}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

const MARKER_COLORS: Record<string, string> = {
  green: '#22c55e',
  blue: '#3b82f6',
  orange: '#f97316',
  purple: '#a855f7',
  red: '#ef4444',
};

function MapPreview({locations}: {locations: LastKnownLocation[]}) {
  const {t} = useI18n();
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);

  useEffect(() => {
    let cancelled = false;
    let observer: ResizeObserver | null = null;

    const init = async () => {
      if (!mapElRef.current || mapRef.current) {
        return;
      }

      const L = await import('leaflet');
      if (cancelled || !mapElRef.current || mapRef.current) {
        return;
      }

      // Patch Leaflet default icon URL resolution
      (L.Icon.Default.prototype as any)._getIconUrl = undefined;
      L.Icon.Default.mergeOptions({
        iconUrl: 'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png',
        iconRetinaUrl:
          'https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png',
        shadowUrl:
          'https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png',
      });

      const map = L.map(mapElRef.current, {
        zoomControl: false,
        attributionControl: false,
      }).setView([37.7749, -122.4194], 12);

      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
      }).addTo(map);

      const locs = locations.filter(l => l.lat != null && l.lng != null);

      for (const loc of locs) {
        const color = MARKER_COLORS[loc.markerColor ?? 'blue'] ?? '#3b82f6';
        const icon = L.divIcon({
          html: `<div style="background:${color};width:14px;height:14px;border-radius:50%;border:2px solid white;box-shadow:0 2px 6px rgba(0,0,0,0.45)"></div>`,
          className: '',
          iconSize: [14, 14],
          iconAnchor: [7, 7],
        });
        L.marker([loc.lat as number, loc.lng as number], {icon})
          .bindTooltip(loc.deviceName, {direction: 'top', offset: [0, -10]})
          .addTo(map);
      }

      if (locs.length > 0) {
        const bounds = L.latLngBounds(
          locs.map(l => [l.lat as number, l.lng as number] as [number, number]),
        );
        map.fitBounds(bounds, {padding: [30, 30], maxZoom: 13});
      }

      mapRef.current = map;
      if (typeof ResizeObserver !== 'undefined' && mapElRef.current) {
        observer = new ResizeObserver(() => map.invalidateSize());
        observer.observe(mapElRef.current);
      }
    };

    void init();

    return () => {
      cancelled = true;
      observer?.disconnect();
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, [locations]);

  return (
    <div className="relative h-64 overflow-hidden rounded-2xl border border-slate-700 xl:h-auto xl:min-h-[110px] xl:flex-1 xl:rounded-xl">
      <div ref={mapElRef} className="h-full w-full" />
      <div className="pointer-events-none absolute left-3 top-3 rounded-lg border border-cyan-400/40 bg-slate-950/80 px-2.5 py-1 text-[11px] text-cyan-300 backdrop-blur-sm">
        {t('web.lastKnownLocationsPanel.liveTracking')}
      </div>
    </div>
  );
}

function MapMarker({color, className}: {color: string; className?: string}) {
  return (
    <span
      className={[
        className ?? '',
        'relative inline-flex h-4 w-4 shrink-0 items-center justify-center',
      ].join(' ')}>
      <span className={`h-3.5 w-3.5 rounded-full border ${dotColor(color)}`} />
    </span>
  );
}

function dotColor(color: string) {
  const colors: Record<string, string> = {
    green: 'border-emerald-900 bg-emerald-400',
    blue: 'border-blue-900 bg-blue-400',
    orange: 'border-orange-900 bg-orange-400',
    purple: 'border-purple-900 bg-purple-400',
    red: 'border-red-900 bg-red-400',
  };

  return colors[color] ?? colors.blue;
}

function pingColor(color: string) {
  const colors: Record<string, string> = {
    green: 'bg-emerald-400',
    blue: 'bg-blue-400',
    orange: 'bg-orange-400',
    purple: 'bg-purple-400',
    red: 'bg-red-400',
  };

  return colors[color] ?? colors.blue;
}

function pinColor(color: string) {
  const colors: Record<string, string> = {
    green: 'text-emerald-400',
    blue: 'text-blue-400',
    orange: 'text-orange-400',
    purple: 'text-purple-400',
    red: 'text-red-400',
  };

  return colors[color] ?? colors.blue;
}
