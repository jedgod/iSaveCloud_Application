// Geographic scope shared by the Global User Map and the Admin pages it links to.
export type GeoScope = {countryCode: string; regionCode: string};

export function readGeoScope(search?: string): GeoScope {
  const params = new URLSearchParams(search ?? (typeof window === 'undefined' ? '' : window.location.search));
  const countryCode = (params.get('countryCode') || '').toUpperCase();
  return {countryCode: /^[A-Z]{2}$/.test(countryCode) ? countryCode : '', regionCode: /^[A-Z_]{3,30}$/.test(params.get('regionCode') || '') ? params.get('regionCode')! : ''};
}
export const geoQuery = (scope: GeoScope) => {
  const params = new URLSearchParams();
  if (scope.countryCode) params.set('countryCode', scope.countryCode);
  else if (scope.regionCode) params.set('regionCode', scope.regionCode);
  return params.toString();
};
export const withGeo = (path: string, scope: GeoScope) => {
  const query = geoQuery(scope);
  return query ? `${path}${path.includes('?') ? '&' : '?'}${query}` : path;
};
export const mapHref = (scope: GeoScope) => withGeo('/admin/mapping', scope);
