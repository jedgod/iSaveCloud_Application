'use client';

import React, {useEffect, useMemo, useRef} from 'react';
import L from 'leaflet';
import {useI18n} from '@/components/i18n-provider';
import {drawRegistrationMarkers, loadRegistrationMarkers} from '@/lib/registration-markers';
import {escapeHtml, FRESHNESS_LABEL, freshnessOf, isValidCoordinate, OSM_ATTRIBUTION, OSM_TILE_URL} from '@/lib/map-utils';

type MapDevice = {
  id: string;
  name: string;
  status: 'Healthy' | 'Warning';
  location: string;
  lastSeen?: string;
  recordedAt?: string;
  freshness?: 'recent' | 'stale' | 'unavailable';
  accuracy?: number | null;
  lat: number;
  lng: number;
  markerColor?: string;
};

export function DeviceMap({
  devices,
  heightClassName = 'h-[420px]',
}: {
  devices: MapDevice[];
  heightClassName?: string;
}): React.JSX.Element {
  const {t} = useI18n();
  const mapElementRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<L.LayerGroup | null>(null);
  const markerByDeviceIdRef = useRef<Map<string, L.Marker>>(new Map());
  const lastCoordinateKeyRef = useRef('');

  const validDevices = useMemo(
    () =>
      devices.filter(device => isValidCoordinate(device.lat, device.lng)),
    [devices],
  );

  const coordinateKey = useMemo(() => {
    return validDevices
      .map(device => `${device.id}:${device.lat.toFixed(5)},${device.lng.toFixed(5)}`)
      .sort()
      .join('|');
  }, [validDevices]);

  const locationBounds = useMemo(() => {
    if (!validDevices.length) {
      return null;
    }

    return L.latLngBounds(
      validDevices.map(device => [device.lat, device.lng] as [number, number]),
    );
  }, [validDevices]);

  const markerIcon = useMemo(() => {
    return (color: string) =>
      L.divIcon({
        className: 'isavecloud-map-marker',
        html: `<span style="--marker-color:${color}"><i></i></span>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
        popupAnchor: [0, -14],
      });
  }, []);

  // Device names and addresses come from users and devices: escape them before they become popup HTML.
  const buildPopup = (device: MapDevice) =>
    `<div style="font-size: 12px; line-height: 1.35;">
      <strong>${escapeHtml(device.name)}</strong><br/>
      ${escapeHtml(device.location)}<br/>
      Status: ${escapeHtml(device.status)} \u00b7 ${FRESHNESS_LABEL[freshnessOf(device.recordedAt, device.freshness)]}${device.lastSeen ? `<br/>Last seen: ${escapeHtml(device.lastSeen)}` : ''}${
        typeof device.accuracy === 'number' ? `<br/>Accuracy: ±${Math.round(device.accuracy)} m` : ''
      }
    </div>`;

  useEffect(() => {
    if (!mapElementRef.current || mapRef.current) {
      return;
    }

    const map = L.map(mapElementRef.current, {
      zoomControl: true,
      attributionControl: true,
      preferCanvas: true,
      worldCopyJump: true,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      minZoom: 2,
      maxZoom: 12,
      maxBounds: [
        [-85, -180],
        [85, 180],
      ],
      maxBoundsViscosity: 0.85,
    }).setView([20, 0], 2);

    map.attributionControl.setPrefix(false);
    L.tileLayer(
      OSM_TILE_URL,
      {
        attribution: OSM_ATTRIBUTION,
        errorTileUrl:
          'data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==',
        subdomains: 'abc',
        maxZoom: 12,
      },
    ).addTo(map);

    const markers = L.layerGroup().addTo(map);
    // R8.3: the registration marker (where each device was registered) is a separate layer with its own distinct marker.
    const registrationLayer = L.layerGroup().addTo(map);
    void loadRegistrationMarkers().then(items => { if (mapRef.current === map) drawRegistrationMarkers(L, registrationLayer, items); });
    mapRef.current = map;
    markersRef.current = markers;
    window.setTimeout(() => map.invalidateSize(), 150);
    // The container can change size with the window (the dashboard fills the viewport), so keep the map in step.
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => map.invalidateSize());
    resizeObserver?.observe(mapElementRef.current);

    return () => {
      resizeObserver?.disconnect();
      map.remove();
      mapRef.current = null;
      markersRef.current = null;
      markerByDeviceIdRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const markers = markersRef.current;
    if (!map || !markers) {
      return;
    }

    const activeIds = new Set(validDevices.map(device => device.id));
    for (const [deviceId, marker] of markerByDeviceIdRef.current) {
      if (!activeIds.has(deviceId)) {
        markers.removeLayer(marker);
        markerByDeviceIdRef.current.delete(deviceId);
      }
    }

    validDevices.forEach(device => {
      const markerBase =
        device.markerColor ||
        (device.status === 'Healthy' ? '#10b981' : '#f59e0b');
      const markerPosition = L.latLng(device.lat, device.lng);
      const existingMarker = markerByDeviceIdRef.current.get(device.id);

      if (existingMarker) {
        existingMarker.setLatLng(markerPosition);
        existingMarker.setIcon(markerIcon(markerBase));
        existingMarker.setOpacity(freshnessOf(device.recordedAt, device.freshness) === 'stale' ? 0.55 : 1);
        existingMarker.bindPopup(buildPopup(device));
        return;
      }

      const marker = L.marker(markerPosition, {
        icon: markerIcon(markerBase),
        keyboard: true,
        title: device.name,
        opacity: freshnessOf(device.recordedAt, device.freshness) === 'stale' ? 0.55 : 1,
      }).bindPopup(buildPopup(device));

      marker.addTo(markers);
      markerByDeviceIdRef.current.set(device.id, marker);
    });

    if (coordinateKey !== lastCoordinateKeyRef.current) {
      lastCoordinateKeyRef.current = coordinateKey;

      if (!locationBounds) {
        map.setView([20, 0], 2, {animate: false});
      } else if (validDevices.length === 1) {
        // One located device: centre on it (the old behaviour showed the whole world and the marker was a dot at sea level).
        map.setView([validDevices[0].lat, validDevices[0].lng], 11, {animate: false});
      } else {
        map.fitBounds(locationBounds.pad(0.45), {
          animate: false,
          maxZoom: 3.25,
          padding: [36, 36],
        });
      }

      window.setTimeout(() => map.invalidateSize(), 100);
    }
  }, [validDevices, coordinateKey, locationBounds, markerIcon]);

  return (
    <div className={`isavecloud-world-map relative overflow-hidden rounded-b-2xl bg-[#9fc7d3] ${heightClassName}`}>
      <div ref={mapElementRef} className="h-full w-full" />
      {!validDevices.length ? (
        <div className="pointer-events-none absolute inset-0 grid place-items-center bg-slate-950/10">
          <div className="rounded-xl border border-slate-300/70 bg-white/90 px-4 py-3 text-center text-sm font-semibold text-slate-700 shadow-sm">
            {t('web.deviceMap.noDeviceLocationsReportedYet')}
          </div>
        </div>
      ) : null}
    </div>
  );
}
