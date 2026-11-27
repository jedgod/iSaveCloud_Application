export function loadConfig(env = process.env) {
  const required = ["DATABASE_URL", "OIDC_JWKS_URL", "OIDC_ISSUER", "OIDC_AUDIENCE", "INTERNAL_GEO_SYNC_SECRET"];
  const missing = required.filter((key) => !env[key]);
  if (missing.length) throw new Error(`Missing required environment variables: ${missing.join(", ")}`);
  return {
    port: Number(env.PORT || 8080),
    databaseUrl: env.DATABASE_URL,
    dbSsl: env.DB_SSL === "true",
    jwksUrl: env.OIDC_JWKS_URL,
    issuer: env.OIDC_ISSUER,
    audience: env.OIDC_AUDIENCE,
    syncSecret: env.INTERNAL_GEO_SYNC_SECRET,
    corsOrigins: (env.CORS_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean),
    trustProxy: env.TRUST_PROXY === "true",
  };
}
