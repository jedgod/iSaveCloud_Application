'use client';

import React, {useEffect, useState} from 'react';
import type * as Leaflet from 'leaflet';
import {
  Copy,
  Download,
  History,
  Loader2,
  LocateFixed,
  Map,
  Navigation,
  RefreshCw,
  Route,
  X,
} from 'lucide-react';

import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {
  deviceLocationApi,
  type DeviceLocationPoint,
} from '../services/device-location.api';
import {
  buildDeviceEventStreamUrl,
  getCurrentUserId,
} from '../services/device-api-client';
import {useI18n} from '@/components/i18n-provider';
import {escapeHtml, OSM_ATTRIBUTION, OSM_TILE_URL} from '@/lib/map-utils';

export function LocateDeviceMenu({
  deviceId,
  deviceName,
  open,
  onOpenChange,
}: {
  deviceId: string;
  deviceName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const {t} = useI18n();
  const [loading, setLoading] = useState(false);
  const [lastLocation, setLastLocation] = useState<DeviceLocationPoint | null>(
    null,
  );
  const [timeline, setTimeline] = useState<DeviceLocationPoint[]>([]);
  const [tab, setTab] = useState<'live' | 'history' | 'playback'>('live');

  async function load() {
    setLoading(true);
    try {
      const [last, history] = await Promise.all([
        deviceLocationApi.lastKnown(deviceId),
        deviceLocationApi.timeline(deviceId),
      ]);

      setLastLocation(last);
      setTimeline(history);
    } finally {
      setLoading(false);
    }
  }

  async function refreshLocation() {
    setLoading(true);
    try {
      const result = await deviceLocationApi.locate(deviceId);
      setLastLocation(result.lastLocation);
      const history = await deviceLocationApi.timeline(deviceId);
      setTimeline(history);
    } finally {
      setLoading(false);
    }
  }

  function copyCoordinates() {
    if (!lastLocation) {
      return;
    }

    navigator.clipboard.writeText(`${lastLocation.lat}, ${lastLocation.lng}`);
  }

  function exportTimeline() {
    window.open(deviceLocationApi.exportUrl(deviceId), '_blank');
  }

  useEffect(() => {
    if (open) {
      void load();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const userId = getCurrentUserId();
    const streamUrl = buildDeviceEventStreamUrl('/devices/location/stream', {
      userId,
    });
    const es = new EventSource(streamUrl);

    es.onmessage = event => {
      try {
        const data = JSON.parse(event.data) as {
          deviceId: string;
          lat: number;
          lng: number;
          updatedAt: string;
        };

        if (data.deviceId !== deviceId) {
          return;
        }

        const livePoint: DeviceLocationPoint = {
          id: `live-${data.updatedAt}`,
          deviceId: data.deviceId,
          lat: data.lat,
          lng: data.lng,
          recordedAt: data.updatedAt,
        };

        setLastLocation(prev => ({
          ...(prev ?? livePoint),
          ...livePoint,
        }));

        setTimeline(prev => {
          const existing = prev[0];
          if (
            existing &&
            existing.recordedAt === livePoint.recordedAt &&
            existing.lat === livePoint.lat &&
            existing.lng === livePoint.lng
          ) {
            return prev;
          }
          return [livePoint, ...prev].slice(0, 100);
        });
      } catch {
        // Ignore malformed stream payloads
      }
    };

    es.onerror = () => {
      // EventSource auto-reconnects on transient failures.
    };

    return () => {
      es.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, deviceId]);

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-2000 isolate bg-black/60 p-3 backdrop-blur-sm sm:p-4">
      <div className="mx-auto flex h-full max-h-[calc(100vh-1.5rem)] max-w-6xl flex-col overflow-hidden rounded-3xl border border-slate-800 bg-[#071426] text-white shadow-2xl sm:max-h-[calc(100vh-2rem)]">
        <header className="flex items-center justify-between border-b border-slate-800 px-4 py-3 sm:px-5 sm:py-4">
          <div>
            <p className="text-xs tracking-[0.26em] text-cyan-300 sm:text-sm sm:tracking-[0.3em]">
              {t('web.locateDeviceMenu.deviceLocation')}
            </p>
            <h2 className="mt-1 text-xl font-black sm:text-2xl">
              {deviceName}
            </h2>
            <p className="text-xs text-slate-400 sm:text-sm">
              {t('web.locateDeviceMenu.realTimeAndLastKnown')}
            </p>
          </div>

          <Button
            variant="outline"
            size="icon"
            className="border-slate-700 bg-slate-900"
            onClick={() => onOpenChange(false)}>
            <X className="h-5 w-5" />
          </Button>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-12 overflow-hidden">
          <main className="col-span-8 min-h-0 overflow-y-auto p-4 xl:p-5">
            <div className="mb-3 flex gap-2 xl:mb-4 xl:gap-2.5">
              <TabButton active={tab === 'live'} onClick={() => setTab('live')}>
                <Map className="h-4 w-4" />
                {t('web.locateDeviceMenu.liveMap')}
              </TabButton>

              <TabButton
                active={tab === 'history'}
                onClick={() => setTab('history')}>
                <History className="h-4 w-4" />
                {t('web.locateDeviceMenu.locationHistory')}
              </TabButton>

              <TabButton
                active={tab === 'playback'}
                onClick={() => setTab('playback')}>
                <Route className="h-4 w-4" />
                {t('web.locateDeviceMenu.routePlayback')}
              </TabButton>
            </div>

            {tab === 'live' && (
              <LiveMap
                deviceId={deviceId}
                location={lastLocation}
                timeline={timeline}
                loading={loading}
              />
            )}
            {tab === 'history' && <LocationTimeline timeline={timeline} />}
            {tab === 'playback' && <RoutePlayback timeline={timeline} />}
          </main>

          <aside className="col-span-4 min-h-0 overflow-y-auto border-l border-slate-800 p-4 xl:p-5">
            <div className="space-y-3">
              <Button
                onClick={() => void refreshLocation()}
                className="h-10 w-full bg-cyan-400 text-[13px] text-slate-950 hover:bg-cyan-300 xl:h-11">
                {loading ? (
                  <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                ) : (
                  <RefreshCw className="mr-2 h-5 w-5" />
                )}
                {t('web.caseOverview.refreshLocation')}
              </Button>

              <Button
                variant="outline"
                onClick={() => setTab('live')}
                className="h-10 w-full border-slate-700 bg-slate-900 text-[13px] xl:h-11">
                <Navigation className="mr-2 h-5 w-5" />
                {t('web.locateDeviceMenu.openLiveTracking')}
              </Button>

              <Button
                variant="outline"
                onClick={() => setTab('history')}
                className="h-10 w-full border-slate-700 bg-slate-900 text-[13px] xl:h-11">
                <History className="mr-2 h-5 w-5" />
                {t('web.locateDeviceMenu.viewLocationHistory')}
              </Button>

              <Button
                variant="outline"
                onClick={copyCoordinates}
                disabled={!lastLocation}
                className="h-10 w-full border-slate-700 bg-slate-900 text-[13px] xl:h-11">
                <Copy className="mr-2 h-5 w-5" />
                {t('web.locateDeviceMenu.copyCoordinates')}
              </Button>

              <Button
                variant="outline"
                onClick={exportTimeline}
                className="h-10 w-full border-slate-700 bg-slate-900 text-[13px] xl:h-11">
                <Download className="mr-2 h-5 w-5" />
                {t('web.locateDeviceMenu.exportTimeline')}
              </Button>
            </div>

            <LocationDetails location={lastLocation} />
          </aside>
        </div>
      </div>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        'flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs sm:px-4 sm:py-2 sm:text-sm',
        active
          ? 'border-cyan-400 bg-cyan-400/10 text-cyan-300'
          : 'border-slate-800 bg-slate-900 text-slate-300',
      ].join(' ')}>
      {children}
    </button>
  );
}

function LiveMap({
  deviceId,
  location,
  timeline,
  loading,
}: {
  deviceId: string;
  location: DeviceLocationPoint | null;
  timeline: DeviceLocationPoint[];
  loading: boolean;
}) {
  const {t} = useI18n();
  const mapElRef = React.useRef<HTMLDivElement | null>(null);
  const mapRef = React.useRef<Leaflet.Map | null>(null);
  const layerRef = React.useRef<Leaflet.LayerGroup | null>(null);
  const markerRef = React.useRef<Leaflet.CircleMarker | null>(null);
  const trailRef = React.useRef<Leaflet.Polyline | null>(null);
  const leafletRef = React.useRef<typeof import('leaflet') | null>(null);

  useEffect(() => {
    let cancelled = false;

    const init = async () => {
      if (!mapElRef.current || mapRef.current) {
        return;
      }

      const L = await import('leaflet');
      if (cancelled || !mapElRef.current || mapRef.current) {
        return;
      }

      leafletRef.current = L;

      const centerLat = location?.lat ?? 37.7749;
      const centerLng = location?.lng ?? -122.4194;

      const map = L.map(mapElRef.current, {
        zoomControl: true,
        attributionControl: true,
      }).setView([centerLat, centerLng], 12);

      L.tileLayer(OSM_TILE_URL, {
        attribution: OSM_ATTRIBUTION,
        maxZoom: 19,
      }).addTo(map);

      const layer = L.layerGroup().addTo(map);
      mapRef.current = map;
      layerRef.current = layer;
    };

    void init();

    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
      layerRef.current = null;
      markerRef.current = null;
      trailRef.current = null;
      leafletRef.current = null;
    };
  }, []);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!L || !map || !layer) {
      return;
    }

    if (markerRef.current) {
      layer.removeLayer(markerRef.current);
      markerRef.current = null;
    }
    if (trailRef.current) {
      layer.removeLayer(trailRef.current);
      trailRef.current = null;
    }

    if (!location) {
      return;
    }

    const marker = L.circleMarker([location.lat, location.lng], {
      radius: 9,
      color: '#06b6d4',
      fillColor: '#22d3ee',
      fillOpacity: 0.9,
      weight: 3,
    }).addTo(layer);

    marker.bindPopup(
      `<div style="font-size:12px;line-height:1.4;min-width:180px;">
        <strong>Device ${escapeHtml(deviceId)}</strong><br/>
        ${location.address ? `${escapeHtml(location.address)}<br/>` : ''}
        Lat: ${location.lat.toFixed(6)}<br/>
        Lng: ${location.lng.toFixed(6)}
      </div>`,
    );

    markerRef.current = marker;

    const ordered = [...timeline].reverse();
    const points = ordered.map(
      point => [point.lat, point.lng] as [number, number],
    );

    if (points.length > 1) {
      const line = L.polyline(points, {
        color: '#22d3ee',
        weight: 3,
        opacity: 0.9,
      }).addTo(layer);
      trailRef.current = line;

      if (points.length > 2) {
        map.fitBounds(line.getBounds(), {padding: [24, 24], maxZoom: 16});
      } else {
        map.flyTo([location.lat, location.lng], Math.max(map.getZoom(), 13), {
          animate: true,
          duration: 0.8,
        });
      }
      return;
    }

    map.flyTo([location.lat, location.lng], Math.max(map.getZoom(), 13), {
      animate: true,
      duration: 0.8,
    });
  }, [deviceId, location, timeline]);

  return (
    <div className="relative h-[min(40vh,24rem)] min-h-64 overflow-hidden rounded-2xl border border-slate-800 bg-[#08172a] xl:h-[min(46vh,28rem)] xl:min-h-72">
      <div className="pointer-events-none absolute inset-0 z-420 bg-[radial-gradient(circle_at_50%_55%,rgba(34,211,238,0.08),transparent_58%)]" />
      <div className="pointer-events-none absolute inset-0 z-420 bg-[linear-gradient(0deg,transparent_48%,rgba(34,211,238,0.08)_49%,rgba(34,211,238,0.08)_51%,transparent_52%),linear-gradient(90deg,transparent_48%,rgba(34,211,238,0.08)_49%,rgba(34,211,238,0.08)_51%,transparent_52%)] bg-size-[42px_42px] opacity-45" />
      <div className="pointer-events-none absolute inset-0 z-420 origin-center animate-[spin_4.2s_linear_infinite] bg-[conic-gradient(from_0deg_at_50%_55%,rgba(34,211,238,0.34)_0deg,rgba(34,211,238,0.1)_24deg,transparent_58deg)]" />
      <div ref={mapElRef} className="h-full w-full" />

      <div className="absolute bottom-3 left-3 z-430 rounded-xl border border-slate-800 bg-slate-950/80 p-3">
        <p className="text-sm font-bold">
          {location?.address ?? t('web.locateDeviceMenu.lastKnownLocationUnavailable')}
        </p>
        <p className="mt-1 text-xs text-slate-400">
          {location
            ? `${location.lat}, ${location.lng}`
            : t('web.locateDeviceMenu.requestAFreshLocationFrom')}
        </p>
      </div>

      <div className="pointer-events-none absolute left-3 top-3 z-430 rounded-lg border border-cyan-400/40 bg-slate-950/90 px-2.5 py-1 text-[10px] text-cyan-300">
        {t('web.locateDeviceMenu.liveTrackingRefresh5s')}
      </div>

      {!location && !loading && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="rounded-xl border border-slate-700 bg-slate-950/80 px-4 py-3 text-sm text-slate-300">
            {t('web.locateDeviceMenu.noLiveLocationYetTap')}
          </div>
        </div>
      )}

      {loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/30">
          <Loader2 className="h-10 w-10 animate-spin text-cyan-300" />
        </div>
      )}

      <LocateFixed className="pointer-events-none absolute right-3 top-3 z-430 h-6 w-6 text-cyan-300" />
    </div>
  );
}

function LocationDetails({location}: {location: DeviceLocationPoint | null}) {
  const {t} = useI18n();
  return (
    <div className="mt-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-4 xl:mt-5 xl:p-5">
      <h3 className="mb-3 text-base font-bold xl:text-lg">{t('web.locateDeviceMenu.locationDetails')}</h3>

      <div className="space-y-2.5 text-[13px] xl:text-sm">
        <Detail
          label={t('web.locateDeviceMenu.coordinates')}
          value={location ? `${location.lat}, ${location.lng}` : 'N/A'}
        />
        <Detail label={t('web.locationTimeline.address')} value={location?.address ?? 'N/A'} />
        <Detail
          label={t('web.activity.timestamp')}
          value={
            location ? new Date(location.recordedAt).toLocaleString() : 'N/A'
          }
        />
        <Detail
          label={t('web.locationTimeline.accuracy')}
          value={location?.accuracy ? `${location.accuracy}m` : 'N/A'}
        />
        <Detail
          label={t('web.locationTimeline.battery')}
          value={location?.battery ? `${location.battery}%` : 'N/A'}
        />
        <Detail label={t('web.backendControls.network')} value={location?.networkType ?? 'N/A'} />
      </div>

      <Badge className="mt-4 text-[11px] bg-emerald-950 text-emerald-300 xl:mt-5">
        {t('web.locateDeviceMenu.consentBasedLocationTracking')}
      </Badge>
    </div>
  );
}

function Detail({label, value}: {label: string; value: string}) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-slate-400">{label}</span>
      <span className="max-w-47.5 text-right text-[13px] text-slate-100 xl:text-sm">
        {value}
      </span>
    </div>
  );
}

function LocationTimeline({timeline}: {timeline: DeviceLocationPoint[]}) {
  const {t} = useI18n();
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
      <h3 className="mb-5 text-xl font-bold">{t('web.locateDeviceMenu.locationHistory')}</h3>

      <div className="space-y-4">
        {timeline.length === 0 ? (
          <p className="text-slate-400">{t('web.locateDeviceMenu.noLocationHistoryYet')}</p>
        ) : (
          timeline.map(point => (
            <div
              key={point.id}
              className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
              <p className="font-semibold">
                {point.address ?? 'Unknown address'}
              </p>
              <p className="mt-1 text-sm text-slate-400">
                {point.lat}, {point.lng}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {new Date(point.recordedAt).toLocaleString()}
              </p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

function RoutePlayback({timeline}: {timeline: DeviceLocationPoint[]}) {
  const {t} = useI18n();
  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
      <h3 className="mb-3 text-xl font-bold">{t('web.locateDeviceMenu.routePlayback')}</h3>
      <p className="text-slate-400">
        {t('web.locateDeviceMenu.routePlaybackUsesTheOrdered')}
      </p>

      <div className="mt-5 rounded-xl border border-slate-800 bg-slate-950 p-5">
        {timeline.length} {t('web.locateDeviceMenu.timelinePointsAvailable')}
      </div>
    </div>
  );
}
