export type RegistrationLocations = {stateProvinces: string[]; cities: string[]};

type CountryNowResponse = {data?: unknown; error?: boolean};
type PlaceDbRegionResponse = {regions?: Array<{name?: unknown}>};
type PlaceDbCityResponse = {places?: Array<{name?: unknown; type?: unknown}>};

function names(values: unknown[]): string[] {
  return [...new Set(values.flatMap(item => {
    const name = typeof item === 'string' ? item : item && typeof item === 'object'
      ? String((item as {name?: unknown}).name || '') : '';
    return name.trim() ? [name.trim()] : [];
  }))].sort((a, b) => a.localeCompare(b)).slice(0, 5000);
}

async function countryNow(country: string): Promise<RegistrationLocations> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const request = (kind: 'states' | 'cities') => fetch(`https://countriesnow.space/api/v0.1/countries/${kind}`, {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({country}), signal: controller.signal,
    }).then(async response => response.ok ? await response.json() as CountryNowResponse : null).catch(() => null);
    const [states, cities] = await Promise.all([request('states'), request('cities')]);
    const stateData = states?.data as {states?: unknown[]} | unknown[] | undefined;
    const rawStates = Array.isArray(stateData) ? stateData : stateData?.states || [];
    const rawCities = Array.isArray(cities?.data) ? cities.data : [];
    return {stateProvinces: names(rawStates), cities: names(rawCities)};
  } finally { clearTimeout(timeout); }
}

async function placeDb(code: string): Promise<RegistrationLocations> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const options = {signal: controller.signal};
    const [regionsResponse, ...cityResponses] = await Promise.all([
      fetch(`https://api.placedb.org/v1/regions/${encodeURIComponent(code)}.json`, options).catch(() => null),
      ...'abcdefghijklmnopqrstuvwxyz'.split('').map(letter =>
        fetch(`https://api.placedb.org/v1/ac/${encodeURIComponent(code)}/${letter}.json`, options).catch(() => null)),
    ]);
    const regions = regionsResponse?.ok ? await regionsResponse.json() as PlaceDbRegionResponse : null;
    const cityResults = await Promise.all(cityResponses.map(response =>
      response?.ok ? response.json() as Promise<PlaceDbCityResponse> : Promise.resolve(null)));
    return {
      stateProvinces: names(regions?.regions || []),
      cities: names(cityResults.flatMap(result => (result?.places || [])
        .filter(place => place.type !== 'region'))),
    };
  } finally { clearTimeout(timeout); }
}

export async function loadRegistrationLocations(country: string, countryCode: string): Promise<RegistrationLocations> {
  let primary: RegistrationLocations = {stateProvinces: [], cities: []};
  try { primary = await countryNow(country); } catch { /* Try the worldwide secondary source. */ }
  if (primary.stateProvinces.length && primary.cities.length) return primary;

  try {
    const secondary = await placeDb(countryCode);
    return {
      stateProvinces: primary.stateProvinces.length ? primary.stateProvinces : secondary.stateProvinces,
      cities: primary.cities.length ? primary.cities : secondary.cities,
    };
  } catch {
    if (primary.stateProvinces.length || primary.cities.length) return primary;
    throw new Error('Location choices are temporarily unavailable. You can enter this location manually.');
  }
}
