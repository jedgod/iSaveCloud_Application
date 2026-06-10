const LOCAL_BACKEND_BASES = [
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

export function getBackendBases(): string[] {
  const configured = [
    normalizeBase(process.env.INTERNAL_API_BASE_URL),
    normalizeBase(process.env.NEXT_PRIVATE_API_BASE_URL),
    normalizeBase(process.env.NEXT_PUBLIC_API_BASE_URL),
  ].filter(Boolean) as string[];

  const candidates =
    process.env.NODE_ENV === 'production'
      ? configured
      : [...configured, ...LOCAL_BACKEND_BASES];

  return candidates.filter((base, index, all) => all.indexOf(base) === index);
}

export function allowLocalAuthFallback(): boolean {
  return (
    process.env.NODE_ENV !== 'production' &&
    process.env.DISABLE_LOCAL_AUTH_FALLBACK !== 'true'
  );
}
