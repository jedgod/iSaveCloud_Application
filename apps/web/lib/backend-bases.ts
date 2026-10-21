const LOCAL_BACKEND_BASES = [
  'http://localhost:4101/api',
  'http://127.0.0.1:4101/api',
  'http://localhost:4000/api',
  'http://127.0.0.1:4000/api',
  'http://localhost:3801/api',
  'http://127.0.0.1:3801/api',
];

function normalizeBase(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }
  return trimmed.replace(/\/$/, '');
}

function isLocalDevelopmentOrigin(origin: string | undefined): boolean {
  if (!origin) {
    return false;
  }

  try {
    const hostname = new URL(origin).hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return (
      hostname === 'localhost' ||
      hostname === '127.0.0.1' ||
      hostname === '::1' ||
      hostname === '[::1]'
    );
  } catch {
    return false;
  }
}

export function getBackendBases(): string[] {
  const configured = [
    normalizeBase(process.env.INTERNAL_API_BASE_URL),
    normalizeBase(process.env.NEXT_PRIVATE_API_BASE_URL),
    normalizeBase(process.env.NEXT_PUBLIC_API_BASE_URL),
    // Kept for compatibility with the existing local and deployed env files.
    normalizeBase(process.env.NEXT_PUBLIC_API_URL),
  ].filter(Boolean) as string[];

  const candidates =
    process.env.NODE_ENV === 'production'
      ? configured
      : [...configured, ...LOCAL_BACKEND_BASES];

  return candidates.filter((base, index, all) => all.indexOf(base) === index);
}

export function allowLocalAuthFallback(origin?: string): boolean {
  const isProductionEnvironment =
    process.env.NODE_ENV === 'production' ||
    process.env.VERCEL_ENV === 'production' ||
    process.env.NEXT_PUBLIC_APP_ENV === 'production';

  return (
    !isProductionEnvironment &&
    process.env.ALLOW_DEV_AUTH === 'true' &&
    process.env.ENABLE_DEMO_AUTH === 'true' &&
    process.env.DISABLE_LOCAL_AUTH_FALLBACK !== 'true' &&
    isLocalDevelopmentOrigin(origin)
  );
}
