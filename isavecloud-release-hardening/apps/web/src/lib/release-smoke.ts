// Import into a CI-only smoke test if desired; no secrets are returned.
export async function verifyApp(baseUrl: string): Promise<void> {
  const url = new URL(baseUrl);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Invalid URL');
  const res = await fetch(new URL('/health/ready', url), { cache: 'no-store' });
  if (!res.ok) throw new Error(`Readiness failed: HTTP ${res.status}`);
}
