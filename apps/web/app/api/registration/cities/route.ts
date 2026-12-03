import {NextResponse} from 'next/server';
import {REGISTRATION_COUNTRIES} from '@/lib/registration-options';

export async function GET(request: Request) {
  const name = new URL(request.url).searchParams.get('country')?.trim() || '';
  const country = REGISTRATION_COUNTRIES.find(item => item.name === name);
  if (!country) return NextResponse.json({error: 'Choose a valid country first.'}, {status: 400});

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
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
    if (!statesResponse?.ok && !citiesResponse?.ok) return NextResponse.json({error: 'Location choices are temporarily unavailable.'}, {status: 503});
    return NextResponse.json({stateProvinces, cities: cityProvinces}, {headers: {'Cache-Control': 'private, max-age=3600'}});
  } catch {
    return NextResponse.json({error: 'Location choices are temporarily unavailable.'}, {status: 503});
  } finally {
    clearTimeout(timeout);
  }
}
