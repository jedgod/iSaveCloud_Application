'use client';

import React, {useEffect, useMemo, useRef} from 'react';
import L from 'leaflet';

type MapDevice = {
  id: string;
  name: string;
  status: 'Healthy' | 'Warning';
  health: number;
  location: string;
  lat: number;
  lng: number;
  markerColor?: string;
};

export function DeviceMap({
  devices,
}: {
  devices: MapDevice[];
}): React.JSX.Element {
  const mapElementRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersRef = useRef<L.LayerGroup | null>(null);

  const center = useMemo<[number, number]>(() => {
    if (!devices.length) {
      return [10.3157, 123.8854];
    }
    const lat =
      devices.reduce((sum, device) => sum + device.lat, 0) / devices.length;
    const lng =
      devices.reduce((sum, device) => sum + device.lng, 0) / devices.length;
    return [lat, lng];
  }, [devices]);

  useEffect(() => {
    if (!mapElementRef.current || mapRef.current) {
      return;
    }

    const map = L.map(mapElementRef.current, {
      zoomControl: true,
      attributionControl: true,
    }).setView(center, 5);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(map);

    const markers = L.layerGroup().addTo(map);
    mapRef.current = map;
    markersRef.current = markers;

    return () => {
      map.remove();
      mapRef.current = null;
      markersRef.current = null;
    };
  }, [center]);

  useEffect(() => {
    const map = mapRef.current;
    const markers = markersRef.current;
    if (!map || !markers) {
      return;
    }

    markers.clearLayers();

    devices.forEach(device => {
      const markerBase =
        device.markerColor ||
        (device.status === 'Healthy' ? '#10b981' : '#f59e0b');

      const marker = L.circleMarker([device.lat, device.lng], {
        radius: 8,
        color: markerBase,
        fillColor: markerBase,
        fillOpacity: 0.9,
        weight: 2,
      }).addTo(markers);

      marker.bindPopup(
        `<div style="font-size: 12px; line-height: 1.35;">
          <strong>${device.name}</strong><br/>
          ${device.location}<br/>
          Health: ${device.health}%<br/>
          Status: ${device.status}
        </div>`,
      );
    });

    map.setView(center, map.getZoom(), {animate: true});
  }, [devices, center]);

  return (
    <div className="h-105 overflow-hidden rounded-b-2xl">
      <div ref={mapElementRef} className="h-full w-full" />
    </div>
  );
}
