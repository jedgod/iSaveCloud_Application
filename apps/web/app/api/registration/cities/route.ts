import {NextResponse} from 'next/server';
import {REGISTRATION_COUNTRIES} from '@/lib/registration-options';

export async function GET(request: Request) {
  const name = new URL(request.url).searchParams.get('country')?.trim() || '';
  const country = REGISTRATION_COUNTRIES.find(item => item.name === name);
  if (!country) return NextResponse.json({error: 'Choose a valid country first.'}, {status: 400});

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const requestData = {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({country: country.name}), signal: controller.signal, cache: 'no-store' as RequestCache};
    const [statesResponse, citiesResponse] = await Promise.all([
      fetch('https://countriesnow.space/api/v0.1/countries/states', requestData).catch(() => null),
      fetch('https://countriesnow.space/api/v0.1/countries/cities', requestData).catch(() => null),
    ]);
    const [statesResult, citiesResult] = await Promise.all([
      statesResponse?.json().catch(() => null) as Promise<{data?: unknown} | null> | undefined,
      citiesResponse?.json().catch(() => null) as Promise<{data?: unknown} | null> | undefined,
    ]);
    const stateData = statesResult?.data as {states?: unknown} | unknown[] | undefined;
    const statesRaw = Array.isArray(stateData) ? stateData : (stateData && Array.isArray((stateData as {states?: unknown}).states) ? (stateData as {states: unknown[]}).states : []);
    const stateProvinces = [...new Set(statesRaw.flatMap(item => {
      const value = typeof item === 'string' ? item : item && typeof item === 'object' ? String((item as {name?: unknown}).name || '') : '';
      return value.trim() ? [value.trim()] : [];
    }))].sort((a, b) => a.localeCompare(b)).slice(0, 2000);
    const cityProvinces = Array.isArray(citiesResult?.data)
      ? [...new Set(citiesResult.data.filter((item): item is string => typeof item === 'string').map(item => item.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)).slice(0, 5000)
      : [];
    if (!stateProvinces.length || !cityProvinces.length) {
      // CountriesNow is the preferred source. PlaceDB provides a second,
      // country-code based source so every supported ISO country can still
      // offer subdivisions and city choices when the primary provider fails.
      // PlaceDB's underlying dataset is CC0 and is served as cacheable JSON.
      const placeDbController = new AbortController();
      const placeDbTimeout = setTimeout(() => placeDbController.abort(), 10000);
      try {
        const headers = {signal: placeDbController.signal, cache: 'force-cache' as RequestCache};
        const [regionsResponse, ...cityResponses] = await Promise.all([
          fetch(`https://api.placedb.org/v1/regions/${country.code}.json`, headers).catch(() => null),
          ...'abcdefghijklmnopqrstuvwxyz'.split('').map(letter =>
            fetch(`https://api.placedb.org/v1/ac/${country.code}/${letter}.json`, headers).catch(() => null),
          ),
        ]);
        const [regionsResult, ...cityResults] = await Promise.all([
          regionsResponse?.json().catch(() => null),
          ...cityResponses.map(response => response?.ok ? response.json().catch(() => null) : Promise.resolve(null)),
        ]) as [{regions?: Array<{name?: unknown}>} | null, ...Array<{places?: Array<{name?: unknown; type?: unknown}>} | null>];
        const fallbackStates = [...new Set([...stateProvinces, ...(regionsResult?.regions || [])
          .map(region => typeof region.name === 'string' ? region.name.trim() : '')
          .filter(Boolean)])].sort((a, b) => a.localeCompare(b)).slice(0, 2000);
        const fallbackCities = [...new Set([...cityProvinces, ...cityResults.flatMap(result => (result?.places || [])
          .filter(place => place.type !== 'region')
          .map(place => typeof place.name === 'string' ? place.name.trim() : '')
          .filter(Boolean))])].sort((a, b) => a.localeCompare(b)).slice(0, 5000);
        if (!fallbackStates.length && !fallbackCities.length) {
          return NextResponse.json({error: 'Location choices are temporarily unavailable.'}, {status: 503});
        }
        return NextResponse.json({stateProvinces: fallbackStates, cities: fallbackCities}, {
          headers: {'Cache-Control': 'public, max-age=3600, stale-while-revalidate=86400'},
        });
      } finally {
        clearTimeout(placeDbTimeout);
      }
    }
    return NextResponse.json({stateProvinces, cities: cityProvinces}, {headers: {'Cache-Control': 'private, max-age=3600'}});
  } catch {
    return NextResponse.json({error: 'Location choices are temporarily unavailable.'}, {status: 503});
  } finally {
    clearTimeout(timeout);
  }
}
