export const REGION_CODES = new Set([
  "NORTH_AMERICA", "LATIN_AMERICA", "EUROPE", "WEST_AFRICA", "EAST_AFRICA",
  "CENTRAL_AFRICA", "SOUTHERN_AFRICA", "MIDDLE_EAST", "SOUTH_ASIA",
  "EAST_ASIA", "SOUTHEAST_ASIA", "OCEANIA", "OTHER",
]);
export const MAP_METRICS = new Set(["users", "newRegistrations", "verified", "plans"]);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function isValidIsoDate(value) {
  if (!DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function parseMapFilters(query = {}, now = new Date()) {
  const countryCode = query.countryCode ? String(query.countryCode).toUpperCase() : undefined;
  const regionCode = query.regionCode ? String(query.regionCode).toUpperCase() : undefined;
  const accountStatus = query.accountStatus ? String(query.accountStatus).toLowerCase() : undefined;
  const planCode = query.planCode ? String(query.planCode).toLowerCase() : undefined;
  const metric = query.metric ? String(query.metric) : "users";
  if (countryCode && !/^[A-Z]{2}$/.test(countryCode)) throw new Error("countryCode must be an ISO alpha-2 code");
  if (regionCode && !REGION_CODES.has(regionCode)) throw new Error("Unsupported regionCode");
  if (accountStatus && !["active", "invited", "suspended", "closed"].includes(accountStatus)) throw new Error("Unsupported accountStatus");
  if (planCode && !/^[a-z0-9_-]{1,32}$/.test(planCode)) throw new Error("Invalid planCode");
  if (!MAP_METRICS.has(metric)) throw new Error("Unsupported metric");
  const defaultTo = now.toISOString().slice(0, 10);
  const defaultFrom = new Date(now.getTime() - 29 * 86400000).toISOString().slice(0, 10);
  const from = query.from ? String(query.from) : defaultFrom;
  const to = query.to ? String(query.to) : defaultTo;
  if (!isValidIsoDate(from) || !isValidIsoDate(to)) {
    throw new Error("from and to must be valid YYYY-MM-DD dates");
  }
  if (from > to) throw new Error("from must be on or before to");
  return { countryCode, regionCode, accountStatus, planCode, metric, from, to };
}

// Alias and column names are internal constants; user values are always bound parameters.
export function scopeWhere(filters, alias = "g") {
  const clauses = [`${alias}.deleted_at IS NULL`];
  const values = [];
  const add = (column, value) => { values.push(value); clauses.push(`${alias}.${column} = $${values.length}`); };
  if (filters.countryCode) add("country_code", filters.countryCode);
  if (filters.regionCode) add("region_code", filters.regionCode);
  if (filters.accountStatus) add("account_status", filters.accountStatus);
  if (filters.planCode) add("plan_code", filters.planCode);
  return { sql: clauses.join(" AND "), values };
}

export function dateRangeWhere(column, from, to, offset = 0) {
  return {
    sql: `${column} >= $${offset + 1}::date AND ${column} < ($${offset + 2}::date + interval '1 day')`,
    values: [from, to],
  };
}
