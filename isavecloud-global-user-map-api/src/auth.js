import { createRemoteJWKSet, jwtVerify } from "jose";
import { timingSafeEqual } from "node:crypto";

export function buildAdminAuth(config) {
  const jwks = createRemoteJWKSet(new URL(config.jwksUrl));
  return async function requireAdminRead(req, res, next) {
    try {
      const match = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || "");
      if (!match) return res.status(401).json({ error: "unauthorized", message: "Bearer token required" });
      const { payload } = await jwtVerify(match[1], jwks, {
        issuer: config.issuer,
        audience: config.audience,
        algorithms: ["RS256"],
      });
      const permissions = Array.isArray(payload.permissions) ? payload.permissions : [];
      const roleAllowed = ["admin", "super_admin"].includes(payload.role);
      if (!payload.sub || !payload.exp || !roleAllowed || !permissions.includes("admin:read") || !permissions.includes("admin:geo:read")) {
        return res.status(403).json({ error: "forbidden", message: "Admin read and geo-read permissions are required" });
      }
      req.auth = { subject: payload.sub, role: payload.role };
      next();
    } catch {
      return res.status(401).json({ error: "unauthorized", message: "Token validation failed" });
    }
  };
}

export function safeSecretEqual(received, expected) {
  if (typeof received !== "string" || typeof expected !== "string") return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
