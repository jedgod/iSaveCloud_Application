'use client';

import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ChevronDown,
  ChevronUp,
  LocateFixed,
  Maximize2,
  MapPin,
  Minus,
  Navigation,
  Plus,
  RefreshCw,
} from 'lucide-react';
import {useLastKnownLocations} from '../hooks/useLastKnownLocations';
import type {LastKnownLocation} from '../services/device-location-panel.api';
import {useI18n} from '@/components/i18n-provider';
import {escapeHtml, freshnessOf, FRESHNESS_LABEL, isValidCoordinate, OSM_ATTRIBUTION, OSM_TILE_URL} from '@/lib/map-utils';
import {drawRegistrationMarkers, loadRegistrationMarkers} from '@/lib/registration-markers';

const MARKER_COLORS: Record<string, string> = {
  green: '#22c55e',
  blue: '#3b82f6',
  orange: '#f97316',
  purple: '#a855f7',
  red: '#ef4444',
};

type FocusRequest = {id: string; n: number} | null;

/**
 * Last known locations on one large map, with the controls that drive it:
 *  View All (list of every device) · fit all devices · centre on the selected device · Follow (keeps the map on the selected device
 *  and refreshes faster) · zoom · refresh. The map is created once; new data only moves the markers, it never resets the view.
 */
export function LastKnownLocationsPanel({
  selectedDeviceId = null,
  onSelectDevice,
  focusRequest = null,
}: {
  selectedDeviceId?: string | null;
  onSelectDevice?: (deviceId: string) => void;
  focusRequest?: FocusRequest;
}) {
  const {t, tx} = useI18n();
  const [follow, setFollow] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const {locations, loading, refreshing, error, updatedAt, refresh} = useLastKnownLocations(follow ? 5000 : 15000);
  const points = useMemo(
    () => locations.filter(item => isValidCoordinate(item.lat, item.lng)),
    [locations],
  );
  const selected = points.find(item => item.deviceId === selectedDeviceId) || null;

  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const leafletRef = useRef<any>(null);
  const layerRef = useRef<any>(null);
  const registrationLayerRef = useRef<any>(null); // R8.3: Registration Location / First Known Location markers, separate from the live ones
  const fittedRef = useRef(false);
  const [ready, setReady] = useState(false);

  // Create the map once.
  useEffect(() => {
    let cancelled = false;
    let observer: ResizeObserver | null = null;
    (async () => {
      const L = await import('leaflet');
      if (cancelled || !mapElRef.current || mapRef.current) return;
      leafletRef.current = L;
      const map = L.map(mapElRef.current, {zoomControl: false, attributionControl: true, worldCopyJump: true, minZoom: 2}).setView([20, 0], 2);
      map.attributionControl.setPrefix(false);
      L.tileLayer(OSM_TILE_URL, {maxZoom: 19, attribution: OSM_ATTRIBUTION}).addTo(map);
      layerRef.current = L.layerGroup().addTo(map);
      registrationLayerRef.current = L.layerGroup().addTo(map);
      mapRef.current = map;
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => map.invalidateSize());
        observer.observe(mapElRef.current);
      }
      setReady(true);
    })();
    return () => {
      cancelled = true;
      observer?.disconnect();
      mapRef.current?.remove();
      mapRef.current = null;
      layerRef.current = null;
      registrationLayerRef.current = null;
      setReady(false);
    };
  }, []);

  // R8.3: where each device was registered (or, with no registration location, its earliest known position). Drawn once the map is ready.
  useEffect(() => {
    const L = leafletRef.current;
    const layer = registrationLayerRef.current;
    if (!ready || !L || !layer) return;
    let cancelled = false;
    void loadRegistrationMarkers().then(items => { if (!cancelled && registrationLayerRef.current === layer) drawRegistrationMarkers(L, layer, items); });
    return () => { cancelled = true; };
  }, [ready]);

  // Markers: rebuilt when the data or the selection changes, but the view (zoom and centre) is left alone.
  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!ready || !L || !map || !layer) return;
    layer.clearLayers();
    for (const point of points) {
      const color = MARKER_COLORS[point.markerColor ?? 'blue'] ?? '#3b82f6';
      const isSelected = point.deviceId === selectedDeviceId;
      const size = isSelected ? 22 : 14;
      const icon = L.divIcon({
        html: `<div style="background:${color};width:${size}px;height:${size}px;border-radius:50%;border:2px solid white;box-shadow:0 0 0 ${isSelected ? 4 : 0}px ${color}55,0 2px 6px rgba(0,0,0,.45)"></div>`,
        className: 'isave-loc-marker',
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });
      const freshness = freshnessOf(point.recordedAt, point.freshness);
      // The uncertainty radius is drawn for the selected device, only when the device reported an accuracy.
      if (isSelected && typeof point.accuracy === 'number' && point.accuracy > 0) {
        L.circle([point.lat as number, point.lng as number], {radius: point.accuracy, color, weight: 1, fillColor: color, fillOpacity: 0.12, interactive: false}).addTo(layer);
      }
      L.marker([point.lat as number, point.lng as number], {icon, zIndexOffset: isSelected ? 1000 : 0, opacity: freshness === 'stale' ? 0.55 : 1})
        .bindTooltip(
          `${escapeHtml(point.deviceName)}<br/>${FRESHNESS_LABEL[freshness]}${point.time ? ` \u00b7 ${escapeHtml(point.time)}` : ''}${typeof point.accuracy === 'number' ? `<br/>\u00b1${Math.round(point.accuracy)} m` : ''}`,
          {direction: 'top', offset: [0, -10]},
        )
        .on('click', () => onSelectDevice?.(point.deviceId))
        .addTo(layer);
    }
    // First time there is data: show every device. With no data the map stays on the world view (no invented default location).
    if (!fittedRef.current && points.length) {
      fittedRef.current = true;
      fitAll();
    }
  }, [ready, points, selectedDeviceId]);

  function fitAll() {
    const L = leafletRef.current;
    const map = mapRef.current;
    if (!L || !map || !points.length) return;
    if (points.length === 1) {
      map.setView([points[0].lat as number, points[0].lng as number], 13, {animate: true});
      return;
    }
    map.fitBounds(L.latLngBounds(points.map(item => [item.lat as number, item.lng as number])), {padding: [40, 40], maxZoom: 14, animate: true});
  }
  function centerOn(point: LastKnownLocation | null, minZoom = 15) {
    const map = mapRef.current;
    if (!map || !point) return;
    map.flyTo([point.lat as number, point.lng as number], Math.max(map.getZoom(), minZoom), {duration: 0.8});
  }

  // Follow: keep the map on the selected device as its position changes.
  useEffect(() => {
    if (!follow || !selected || !mapRef.current) return;
    mapRef.current.panTo([selected.lat as number, selected.lng as number], {animate: true});
  }, [follow, selected?.lat, selected?.lng, selected?.deviceId]);
  useEffect(() => {
    if (follow && selected) centerOn(selected);
  }, [follow]);

  // "Show on map" from a row in the table.
  useEffect(() => {
    if (!focusRequest || !ready) return;
    const target = points.find(item => item.deviceId === focusRequest.id);
    if (target) centerOn(target);
  }, [focusRequest?.n, ready, points]);

  const now = useNow(1000);
  const seconds = updatedAt ? Math.max(0, Math.round((now - updatedAt) / 1000)) : null;
  const state = error ? 'error' : follow ? 'follow' : 'auto';
  const badge = {
    auto: {dot: 'bg-green-400', text: 'text-green-300', label: 'AUTO-REFRESH 15s'},
    follow: {dot: 'bg-cyan-400', text: 'text-cyan-300', label: 'FOLLOWING · 5s'},
    error: {dot: 'bg-red-400', text: 'text-red-300', label: 'OFFLINE'},
  }[state];

  const controlClass = 'grid h-8 w-8 place-items-center rounded-lg border border-slate-700 bg-slate-900/70 text-slate-300 transition-colors hover:border-cyan-400/50 hover:text-white disabled:cursor-not-allowed disabled:opacity-40';

  return (
    <div className="flex flex-col overflow-hidden rounded-3xl border border-slate-800 bg-linear-to-b from-[#0a1730] via-[#071426] to-[#06111d] shadow-[0_24px_80px_rgba(0,0,0,0.35)] xl:h-full xl:min-h-0 xl:rounded-xl">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-800/80 px-5 py-4 xl:px-4 xl:py-2.5">
        <div className="min-w-0">
          <p className="text-[11px] font-bold uppercase tracking-wide text-cyan-300">{t('web.advanced.lastKnownLocations')}</p>
          <p className="mt-1 truncate text-sm text-slate-400 xl:mt-0 xl:text-xs">{t('web.lastKnownLocationsPanel.liveTrackingFromRegisteredDevices')}</p>
        </div>
        <div
          className="flex shrink-0 items-center gap-2 rounded-lg border border-slate-700 bg-slate-950/60 px-2.5 py-1 text-[10px]"
          title={tx('Locations are re-checked automatically; Follow refreshes every 5 seconds.')}>
          <span className="relative flex h-2 w-2">
            {state !== 'error' ? <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${badge.dot}`} /> : null}
            <span className={`relative inline-flex h-2 w-2 rounded-full ${badge.dot}`} />
          </span>
          <b className={`tracking-wide ${badge.text}`}>{badge.label}</b>
          <span className="hidden text-slate-400 2xl:inline">{seconds === null ? tx('loading…') : `${tx('Updated')} ${ago(seconds)}`}</span>
        </div>
      </div>

      <div className="relative p-4 xl:min-h-0 xl:flex-1 xl:p-2.5">
        <div className="relative h-72 overflow-hidden rounded-2xl border border-slate-700 xl:h-full xl:rounded-xl">
          <div ref={mapElRef} className="h-full w-full" />
          {!loading && !points.length ? (
            <div className="pointer-events-none absolute inset-0 z-[500] grid place-items-center bg-slate-950/40">
              <p className="flex items-center gap-2 rounded-xl border border-slate-600/60 bg-slate-950/85 px-4 py-2 text-xs text-slate-200">
                <MapPin className="h-4 w-4 text-cyan-300" />
                {tx('No device locations reported yet')}
              </p>
            </div>
          ) : null}
          {selected ? (
            <div className="pointer-events-none absolute left-3 top-3 z-[500] max-w-[70%] rounded-lg border border-cyan-400/40 bg-slate-950/85 px-2.5 py-1 text-[11px] text-cyan-200 backdrop-blur-sm">
              <b className="block truncate">{selected.deviceName}</b>
              <span className="block truncate text-slate-400">{selected.address || `${(selected.lat as number).toFixed(4)}, ${(selected.lng as number).toFixed(4)}`}</span>
            </div>
          ) : null}
        </div>
      </div>

      {listOpen ? (
        <div className="max-h-[42%] shrink-0 overflow-y-auto border-t border-slate-800/80 bg-[#071224]">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-slate-900/90 text-[10px] uppercase tracking-wide text-slate-400">
              <tr>
                <th className="px-3 py-1.5">{t('web.lastKnownLocationsPanel.phoneName')}</th>
                <th className="px-3 py-1.5">{t('web.lastKnownLocationsPanel.time')}</th>
                <th className="px-3 py-1.5">{t('web.lastKnownLocationsPanel.currentAddressLocation')}</th>
              </tr>
            </thead>
            <tbody>
              {locations.map(item => {
                const hasPoint = Number.isFinite(item.lat) && Number.isFinite(item.lng);
                return (
                  <tr
                    key={item.deviceId}
                    onClick={() => {
                      onSelectDevice?.(item.deviceId);
                      if (hasPoint) centerOn(item);
                    }}
                    className={`cursor-pointer border-t border-slate-800/80 hover:bg-cyan-500/5 ${item.deviceId === selectedDeviceId ? 'bg-cyan-500/10' : ''}`}>
                    <td className="px-3 py-1.5 font-medium text-white">
                      <span className="inline-flex items-center gap-2">
                        <i className="h-2.5 w-2.5 rounded-full" style={{background: MARKER_COLORS[item.markerColor] ?? '#3b82f6'}} />
                        {item.deviceName}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-1.5 text-slate-300">{item.time}</td>
                    <td className="px-3 py-1.5 text-slate-300"><span className="block max-w-56 truncate">{item.address || (hasPoint ? '' : '—')}</span></td>
                  </tr>
                );
              })}
              {!locations.length ? (
                <tr><td colSpan={3} className="px-3 py-4 text-center text-slate-400">{loading ? t('web.lastKnownLocationsPanel.loadingLocations') : tx('No device locations reported yet')}</td></tr>
              ) : null}
            </tbody>
          </table>
        </div>
      ) : null}

      <div className="flex shrink-0 items-center justify-between gap-2 border-t border-slate-800/80 px-4 py-2 xl:px-3 xl:py-1.5">
        <button
          type="button"
          onClick={() => setListOpen(value => !value)}
          aria-expanded={listOpen}
          className="inline-flex items-center gap-1 text-sm font-semibold text-blue-400 hover:text-blue-300">
          {listOpen ? t('web.advanced.hideAll') : t('web.activity.viewAll')}
          {listOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
        </button>
        <div className="flex items-center gap-1.5" role="toolbar" aria-label={tx('Map controls')}>
          <button type="button" onClick={fitAll} disabled={!points.length} className={controlClass} title={tx('Fit all devices')} aria-label={tx('Fit all devices')}>
            <Maximize2 className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => centerOn(selected)} disabled={!selected} className={controlClass} title={tx('Centre on selected device')} aria-label={tx('Centre on selected device')}>
            <LocateFixed className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setFollow(value => !value)}
            disabled={!selected}
            aria-pressed={follow}
            title={selected ? tx('Follow the selected device') : tx('Select a device to follow it')}
            className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              follow ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200' : 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-cyan-400/50 hover:text-white'
            }`}>
            <Navigation className={`h-3.5 w-3.5 ${follow ? 'animate-pulse' : ''}`} />
            {tx('Follow')}
          </button>
          <span className="mx-0.5 h-5 w-px bg-slate-700" />
          <button type="button" onClick={() => mapRef.current?.zoomOut()} className={controlClass} title={tx('Zoom out')} aria-label={tx('Zoom out')}>
            <Minus className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => mapRef.current?.zoomIn()} className={controlClass} title={tx('Zoom in')} aria-label={tx('Zoom in')}>
            <Plus className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => void refresh()} className={controlClass} title={tx('Refresh locations')} aria-label={tx('Refresh locations')}>
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>
    </div>
  );
}

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}
function ago(seconds: number) {
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  return `${Math.floor(seconds / 60)}m ago`;
}
