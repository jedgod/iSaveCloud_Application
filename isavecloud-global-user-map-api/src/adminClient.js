const API_BASE = "/api/v1/admin";
const MAP_BASE = `${API_BASE}/global-user-map`;

function queryString(filters = {}) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value !== undefined && value !== null && value !== "") params.set(key, String(value));
  return params.toString();
}

export async function adminFetch(path, { token, signal, ...options } = {}) {
  const response = await fetch(path, { ...options, signal, headers: { Accept: "application/json", ...(options.headers || {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const error = new Error(body.message || `Admin API failed (${response.status})`);
    error.status = response.status;
    error.code = body.error;
    throw error;
  }
  if (response.status === 204) return null;
  return response.json();
}

export const globalUserMapApi = {
  dashboard(filters, options) { return adminFetch(`${MAP_BASE}?${queryString(filters)}`, options); },
  summary(filters, options) { return adminFetch(`${MAP_BASE}/summary?${queryString(filters)}`, options); },
  countries(filters, options) { return adminFetch(`${MAP_BASE}/countries?${queryString(filters)}`, options); },
  regions(filters, options) { return adminFetch(`${MAP_BASE}/regions?${queryString(filters)}`, options); },
  trends(filters, granularity = "day", options) { return adminFetch(`${MAP_BASE}/trends?${queryString({...filters,granularity})}`, options); },
  insights(filters, options) { return adminFetch(`${MAP_BASE}/insights?${queryString(filters)}`, options); },
  supportCoverage(options) { return adminFetch(`${MAP_BASE}/support-coverage`, options); },
};

// Geographic scope is carried from map selection into related page routes and API calls.
export const geoAdminPages = {
  users: { href: "/admin/users", api: `${API_BASE}/users/geo-summary` },
  devices: { href: "/admin/devices-sessions", api: `${API_BASE}/devices/geo-summary` },
  security: { href: "/admin/security", api: `${API_BASE}/security/geo-summary` },
  storage: { href: "/admin/storage-plans", api: `${API_BASE}/storage/geo-summary` },
  files: { href: "/admin/files-sharing", api: `${API_BASE}/files/geo-summary` },
  billing: { href: "/admin/billing", api: `${API_BASE}/billing/geo-summary` },
  support: { href: "/admin/support-tickets", api: `${API_BASE}/support/geo-summary` },
  audit: { href: "/admin/audit-logs", api: `${API_BASE}/audit/geo-summary` },
};

export function buildGeoDrilldown(pageKey, filters = {}) {
  const page = geoAdminPages[pageKey];
  if (!page) throw new Error(`Unknown geographic drilldown page: ${pageKey}`);
  return `${page.href}?${queryString(filters)}`;
}

export function buildMapHref(filters = {}) {
  return `/admin/mapping?${queryString(filters)}`;
}

export async function loadPageGeoSummary(pageKey, filters, options) {
  const page = geoAdminPages[pageKey];
  if (!page) throw new Error(`Unknown geographic page: ${pageKey}`);
  return adminFetch(`${page.api}?${queryString(filters)}`, options);
}
