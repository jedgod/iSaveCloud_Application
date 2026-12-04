/**
 * Refuses to start a production process with unsafe or missing configuration. Returns the list of problems (empty = ok) so tests can assert on it.
 * Development stays permissive on purpose; production fails closed with every problem named at once.
 */
export function configProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  const problems: string[] = [];
  const need = (name: string, why: string) => {
    if (!env[name]) problems.push(`${name} is required (${why})`);
  };
  if (env.NODE_ENV !== 'production') return problems;

  need('DATABASE_URL', 'PostgreSQL');
  need('JWT_SECRET', 'must equal the iSaveCloud API signing secret');
  if (env.JWT_SECRET && env.JWT_SECRET.length < 32) problems.push('JWT_SECRET must be at least 32 characters');
  if (!env.PUBLIC_MDM_BASE_URL?.startsWith('https://')) problems.push('PUBLIC_MDM_BASE_URL must be an https:// URL (Apple devices only enroll over TLS)');
  if (!env.APP_BASE_URL?.startsWith('https://')) problems.push('APP_BASE_URL must be an https:// URL (CORS origin)');
  need('MDM_DATA_KEY_REF', 'envelope-encryption key reference');
  if (env.MDM_DATA_KEY_REF?.startsWith('env://') && env.MDM_ALLOW_ENV_SECRETS !== 'true') problems.push('MDM_DATA_KEY_REF must point at a KMS-protected secret, not an environment variable');
  need('PLATFORM_INTERNAL_API_URL', 'Recovery/Evidence bridge');
  need('PLATFORM_SERVICE_TOKEN_SECRET_REF', 'bridge signing secret');
  if (env.REDIS_URL === undefined) problems.push('REDIS_URL is required in production (durable command queue)');
  if (env.ALLOW_DEV_AUTH === 'true') problems.push('ALLOW_DEV_AUTH must not be set in production');
  need('MDM_METRICS_TOKEN', 'bearer token that authenticates the Prometheus metrics endpoint');
  if (env.MDM_METRICS_TOKEN && env.MDM_METRICS_TOKEN.length < 32) problems.push('MDM_METRICS_TOKEN must be at least 32 characters');
  if (env.ANDROID_SERVICE_ACCOUNT_SECRET_REF) {
    need('PUBSUB_PUSH_AUDIENCE', 'Pub/Sub push token audience');
    need('PUBSUB_PUSH_SERVICE_ACCOUNT', 'Pub/Sub push service account');
  }
  return problems;
}

export function assertProductionConfig(env: NodeJS.ProcessEnv = process.env): void {
  const problems = configProblems(env);
  if (problems.length) throw new Error(`Unsafe production configuration:\n - ${problems.join('\n - ')}`);
}
