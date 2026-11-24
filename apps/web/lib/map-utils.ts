// Shared by every map in the app (Dashboard, My Devices, Lost/Stolen Recovery) so they treat positions, labels and tiles the same way.

export const OSM_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
// OpenStreetMap's tile policy requires visible attribution.
export const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';

/** Leaflet popups and tooltips render strings as HTML, so anything that came from a device or user (names, addresses) must be escaped. */
export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[char] as string);
}

/**
 * A plottable fix: present, numeric and in range. 0,0 is a valid place on Earth, so it is NOT rejected here; a report is "unset" only when
 * the reporting protocol says so (a missing/null coordinate), which this check treats as invalid because null/'' are refused before conversion.
 */
export function isValidCoordinate(lat: unknown, lng: unknown): boolean {
  if (lat === null || lat === undefined || lng === null || lng === undefined || lat === '' || lng === '') return false;
  const la = Number(lat);
  const lo = Number(lng);
  return Number.isFinite(la) && Number.isFinite(lo) && la >= -90 && la <= 90 && lo >= -180 && lo <= 180;
}

/** Accuracy in metres only when the device actually reported one (null otherwise; never a made-up default). */
export function accuracyMeters(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}
