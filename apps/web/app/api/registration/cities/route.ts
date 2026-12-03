import {NextResponse} from 'next/server';
import {REGISTRATION_COUNTRIES} from '@/lib/registration-options';

export async function GET(request: Request) {
  const name = new URL(request.url).searchParams.get('country')?.trim() || '';
  const country = REGISTRATION_COUNTRIES.find(item => item.name === name);
  if (!country) return NextResponse.json({error: 'Choose a valid country first.'}, {status: 400});

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch('https://countriesnow.space/api/v0.1/countries/cities', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({country: country.name}),
      signal: controller.signal,
      cache: 'no-store',
    });
    const result = await response.json().catch(() => null) as {error?: boolean; data?: unknown} | null;
    if (!response.ok || !Array.isArray(result?.data)) {
      return NextResponse.json({error: 'City choices are temporarily unavailable.'}, {status: 503});
    }
    const cities = [...new Set(result.data.filter((item): item is string => typeof item === 'string').map(item => item.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    return NextResponse.json({cities}, {headers: {'Cache-Control': 'private, max-age=3600'}});
  } catch {
    return NextResponse.json({error: 'City choices are temporarily unavailable.'}, {status: 503});
  } finally {
    clearTimeout(timeout);
  }
}
