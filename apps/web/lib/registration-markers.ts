// R8.3: the registration marker shared by the Dashboard, My Devices and Recovery Center maps.
// A device's Registration Location is where it reported being when it was registered (with consent). It is drawn as a square flag marker,
// visibly different from the round live-position markers. A device with no registration location can show its earliest routine report as
// "First Known Location" (hollow marker). Nothing is estimated: both come straight from the API, and an absent value draws nothing.
import type * as Leaflet from 'leaflet';
import {liveRequest} from '@/lib/live-api-client';
import {escapeHtml, isValidCoordinate} from '@/lib/map-utils';

export type RegistrationPoint = {
  deviceId: string;
  label: 'Registration Location' | 'Registration QR Scan Location' | 'Registration NFC Scan Location' | 'First Known Location';
  lat: number;
  lng: number;
  accuracy: number | null;
  capturedAt?: string;
  recordedAt?: string;
  source: string;
  method?: string;
  attestation?: 'SIGNED' | 'UNATTESTED';
  legalHold?: boolean;
  pairedScan?: boolean;
  note?: string;
};
export type RegistrationMarker = {
  deviceId: string;
  deviceName: string;
  registration: (RegistrationPoint & {label: 'Registration Location' | 'Registration QR Scan Location' | 'Registration NFC Scan Location'}) | null;
  firstKnown: (RegistrationPoint & {label: 'First Known Location'}) | null;
};

export async function loadRegistrationMarkers(): Promise<RegistrationMarker[]> {
  try {
    const rows = await liveRequest<RegistrationMarker[]>('/devices/registration-locations');
    return Array.isArray(rows) ? rows : [];
  } catch {
    return []; // an unavailable service draws no marker; it never invents one
  }
}

const SOURCE_LABEL: Record<string, string> = {
  DEVICE_GPS: "the device's own GPS",
  DEVICE_USB: "the device's last location fix, read over USB",
  BROWSER_GEOLOCATION: 'the browser on the registering computer',
  MOBILE_REALTIME: "the phone app's location report",
  DEVICE_AGENT: 'the device agent',
  DEVICE_HEARTBEAT: 'a device heartbeat',
  RECOVERY_REPORT: 'a recovery report',
  PANEL: 'a manual entry',
};

function popup(name: string, point: RegistrationPoint): string {
  const when = point.capturedAt || point.recordedAt;
  const paired = point.label === 'Registration QR Scan Location' || point.label === 'Registration NFC Scan Location' || point.pairedScan === true;
  const verified = paired
    ? (point.note || 'Registration QR scan location \u2014 reported by the scanning phone; not confirmed as the registered device\u2019s location.')
    : point.label === 'Registration Location'
      ? point.attestation === 'SIGNED' ? 'Reported with a verified device signature' : 'Not hardware-verified: the device had no signing key yet'
      : 'Earliest routine report. Registration location was not recorded.';
  return `<div style="font-size:12px;line-height:1.35;">
    <strong>${escapeHtml(point.label)}</strong><br/>${escapeHtml(name)}<br/>
    ${when ? `${point.label === 'Registration Location' ? 'Captured' : 'Reported'}: ${escapeHtml(new Date(when).toLocaleString())}<br/>` : ''}
    ${typeof point.accuracy === 'number' ? `Accuracy: ±${Math.round(point.accuracy)} m<br/>` : 'Accuracy: not reported<br/>'}
    ${paired ? '' : `Source: ${escapeHtml(SOURCE_LABEL[point.source] || point.source)}<br/>`}
    ${escapeHtml(verified)}${point.legalHold ? '<br/>Under legal hold' : ''}
  </div>`;
}

function icon(L: typeof Leaflet, kind: RegistrationPoint['label']) {
  const registration = kind !== 'First Known Location';
  // A rotated square with an "R" (registration) or "F" (first known): a different shape from every live-position dot.
  const html = `<div style="width:24px;height:24px;transform:rotate(45deg);background:${registration ? '#1d4ed8' : '#fff'};border:3px solid ${registration ? '#fff' : '#1d4ed8'};box-shadow:0 0 0 2px #1d4ed8,0 2px 6px rgba(0,0,0,.45);display:grid;place-items:center;border-radius:4px"><span style="transform:rotate(-45deg);font:700 11px/1 system-ui;color:${registration ? '#fff' : '#1d4ed8'}">${kind === 'Registration QR Scan Location' ? 'Q' : kind === 'Registration NFC Scan Location' ? 'N' : registration ? 'R' : 'F'}</span></div>`;
  return L.divIcon({html, className: 'isave-registration-marker', iconSize: [30, 30], iconAnchor: [15, 15], popupAnchor: [0, -14]});
}

/** Redraws the layer: one marker per device that has a registration location (or First Known Location). `onlyDeviceId` limits it to one device. */
export function drawRegistrationMarkers(L: typeof Leaflet, layer: Leaflet.LayerGroup, markers: RegistrationMarker[], onlyDeviceId?: string | null): Leaflet.LatLng[] {
  layer.clearLayers();
  const placed: Leaflet.LatLng[] = [];
  for (const item of markers) {
    if (onlyDeviceId && item.deviceId !== onlyDeviceId) continue;
    const point = item.registration || item.firstKnown;
    if (!point || !isValidCoordinate(point.lat, point.lng)) continue;
    const at = L.latLng(point.lat, point.lng);
    L.marker(at, {icon: icon(L, point.label), title: `${point.label}: ${item.deviceName}`, zIndexOffset: 500, keyboard: true})
      .bindPopup(popup(item.deviceName, point))
      .addTo(layer);
    if (item.registration && typeof point.accuracy === 'number' && point.accuracy > 0) {
      L.circle(at, {radius: point.accuracy, color: '#1d4ed8', weight: 1, fillColor: '#1d4ed8', fillOpacity: 0.08, dashArray: '4 4', interactive: false}).addTo(layer);
    }
    placed.push(at);
  }
  return placed;
}
