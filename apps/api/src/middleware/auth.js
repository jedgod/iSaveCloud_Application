const crypto = require('crypto');
const {pool} = require('../db');
const {hasFeature} = require('../billing/plan-access');

const DEMO_EMAIL = String(process.env.DEMO_EMAIL || '')
  .trim()
  .toLowerCase();
const ALLOW_DEV_AUTH = process.env.NODE_ENV !== 'production' && process.env.ALLOW_DEV_AUTH === 'true';
const DEMO_AUTH_ENABLED =
  ALLOW_DEV_AUTH &&
  process.env.ENABLE_DEMO_AUTH === 'true' &&
  DEMO_EMAIL.length > 3;
const SIGNED_DEVELOPMENT_DEMO_ENABLED = ALLOW_DEV_AUTH;

function base64Url(input) {
  return Buffer.from(input).toString('base64url');
}

/** Raised for any token that must be rejected. The message is safe to show a client (no configuration detail). */
class AuthTokenError extends Error {
  constructor(message = 'Invalid token') {
    super(message);
    this.name = 'AuthTokenError';
  }
}

const CLOCK_SKEW_SECONDS = 60;
const MIN_KEY_LENGTH = 32;

// ---- configuration (read per call so rotation and tests need no restart)
const issuer = () => process.env.JWT_ISSUER || 'isavecloud-api';
const audience = () => process.env.JWT_AUDIENCE || 'isavecloud-clients';
const requireIssAud = () => String(process.env.JWT_REQUIRE_ISS_AUD || '').toLowerCase() === 'true';
const legacySecret = () => process.env.JWT_SECRET || process.env.AUTH_TOKEN_SECRET || '';

function keyRing() {
  if (!process.env.JWT_KEYS) return {};
  let ring;
  try {
    ring = JSON.parse(process.env.JWT_KEYS);
  } catch {
    throw new Error('JWT_KEYS is not valid JSON');
  }
  if (!ring || typeof ring !== 'object' || Array.isArray(ring)) throw new Error('JWT_KEYS must be an object of kid -> secret');
  return ring;
}

/** The key new tokens are signed with: the active ring key if JWT_ACTIVE_KID is set, otherwise the legacy secret. */
function activeSigningKey() {
  const kid = process.env.JWT_ACTIVE_KID;
  if (kid) {
    const secret = keyRing()[kid];
    if (typeof secret !== 'string' || secret.length < MIN_KEY_LENGTH) {
      throw new Error('JWT_ACTIVE_KID must name a JWT_KEYS entry of at least 32 characters');
    }
    return {kid, secret};
  }
  const secret = legacySecret();
  if (!secret) throw new Error('JWT_SECRET is required');
  return {kid: null, secret};
}

/** The key a presented token must verify against. Unknown kid -> reject; no kid -> legacy secret only. */
function verificationSecret(kid) {
  if (kid !== null) {
    const secret = Object.prototype.hasOwnProperty.call(keyRing(), kid) ? keyRing()[kid] : undefined;
    if (typeof secret !== 'string' || secret.length < MIN_KEY_LENGTH) throw new AuthTokenError();
    return secret;
  }
  const secret = legacySecret();
  if (!secret) throw new AuthTokenError();
  return secret;
}

function hmac(secret, body) {
  return crypto.createHmac('sha256', secret).update(body).digest('base64url');
}

function signAccessToken(payload) {
  const {kid, secret} = activeSigningKey();
  const now = Math.floor(Date.now() / 1000);
  const body = base64Url(
    JSON.stringify({
      ...payload,
      iat: now,
      jti: crypto.randomUUID(), // lets ONE token be revoked (lib/token-revocation.js) without ending the session
      iss: issuer(),
      aud: audience(),
      ...(kid ? {kid} : {}),
      exp: now + Number(process.env.ACCESS_TOKEN_TTL_SECONDS || 900),
    }),
  );
  return `${body}.${hmac(secret, body)}`;
}

function verifyAccessToken(token) {
  const parts = String(token || '').split('.');
  const [body, signature] = parts;
  if (parts.length !== 2 || !body || !signature) throw new AuthTokenError();

  // The payload is decoded ONLY to learn which key to verify with (kid). No other claim is trusted until the signature
  // has been verified against a key from the configured ring / legacy secret.
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw new AuthTokenError();
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new AuthTokenError();
  const kid = payload.kid === undefined ? null : payload.kid;
  if (kid !== null && (typeof kid !== 'string' || kid.length > 64)) throw new AuthTokenError();

  const expected = Buffer.from(hmac(verificationSecret(kid), body));
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) throw new AuthTokenError();

  const now = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(payload.exp) || payload.exp <= now) throw new AuthTokenError('Token expired');
  if (payload.nbf !== undefined && !(Number.isFinite(payload.nbf) && payload.nbf <= now + CLOCK_SKEW_SECONDS)) throw new AuthTokenError();
  if (payload.iat !== undefined && !(Number.isFinite(payload.iat) && payload.iat <= now + CLOCK_SKEW_SECONDS)) throw new AuthTokenError();

  // Tokens minted before issuer/audience existed are accepted until JWT_REQUIRE_ISS_AUD=true (one token lifetime after
  // rollout); a token that carries them must match this deployment.
  if (payload.iss !== undefined && payload.iss !== issuer()) throw new AuthTokenError();
  if (payload.aud !== undefined && !(Array.isArray(payload.aud) ? payload.aud : [payload.aud]).includes(audience())) throw new AuthTokenError();
  if (requireIssAud() && (payload.iss === undefined || payload.aud === undefined)) throw new AuthTokenError();
  return payload;
}

async function requireAuth(req, res, next) {
  try {
    // Routers are composed in layers (for example upgraded backup routes
    // followed by legacy read routes). Do not revalidate and overwrite an
    // identity that this same request has already authenticated.
    if (req.auth?.userId && req.user) {
      return next();
    }
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      return res.status(401).json({error: 'Missing token'});
    }

    const decoded = verifyAccessToken(header.replace('Bearer ', ''));
    if (decoded.sid) {
      // Session must be live AND this specific token must not be on the deny-list. If the deny-list table does not exist
      // yet (migration 20261124 not applied) fall back to the session-only check; any other failure is fail-closed.
      const active = await pool
        .query(
          `SELECT s.id FROM auth_sessions s WHERE s.id=$1 AND s."userId"=$2 AND s.revoked_at IS NULL AND s.expires_at>NOW()
              AND NOT EXISTS (SELECT 1 FROM revoked_tokens r WHERE r.jti=$3)`,
          [String(decoded.sid), String(decoded.sub), String(decoded.jti || '')],
        )
        .catch(error =>
          error && error.code === '42P01'
            ? pool
                .query(
                  `SELECT id FROM auth_sessions WHERE id=$1 AND "userId"=$2 AND revoked_at IS NULL AND expires_at>NOW()`,
                  [String(decoded.sid), String(decoded.sub)],
                )
                .catch(() => ({rowCount: 0}))
            : {rowCount: 0},
        );
      if (!active.rowCount)
        return res.status(401).json({error: 'Session is no longer active'});
    } else if (process.env.NODE_ENV === 'production') {
      return res.status(401).json({error: 'Legacy session must sign in again'});
    }
    if (
      decoded.demo === true &&
      (DEMO_AUTH_ENABLED || SIGNED_DEVELOPMENT_DEMO_ENABLED)
    ) {
      const planId = String(decoded.planId || 'free').toLowerCase();
      const tier = String(decoded.tier || 'FREE').toUpperCase();
      const demoEmail = String(decoded.email || DEMO_EMAIL || '').toLowerCase();
      req.user = {
        id: 'local-demo-user',
        email: demoEmail,
        full_name:
          demoEmail === 'jwonder@isavecloud.com'
            ? 'Jerry Wonder'
            : 'iSaveCloud Demo Owner',
        subscription_status: 'active',
        trial_start: null,
        trial_end: null,
        trial_started_at: null,
        trial_expires_at: null,
        revenuecat_customer_id: null,
        card_on_file: true,
        tier,
        plan_id: planId,
        storage_limit_gb:
          planId === 'enterprise'
            ? 110
            : planId === 'pro'
            ? 20
            : planId === 'basic'
            ? 10
            : 3,
        max_devices:
          planId === 'enterprise'
            ? null
            : planId === 'pro'
            ? 25
            : planId === 'basic'
            ? 5
            : 1,
      };
      req.auth = {
        userId: 'local-demo-user',
        sessionId: String(decoded.sid || ''),
        email: demoEmail,
      };
      return next();
    }
    await pool
      .query(
        `ALTER TABLE users
        ADD COLUMN IF NOT EXISTS card_on_file BOOLEAN DEFAULT false,
        ADD COLUMN IF NOT EXISTS account_deleted_at TIMESTAMP`,
      )
      .catch(() => {});
    const result = await pool.query(
      `
        SELECT
          u.id,
          u.email,
          COALESCE(u.role, 'user') AS role,
          COALESCE(u.full_name, u.name, u.email) AS full_name,
          COALESCE(u.subscription_status, 'active') AS subscription_status,
          u.trial_start,
          u.trial_end,
          u.trial_started_at,
          u.trial_expires_at,
          u.revenuecat_customer_id,
          COALESCE(u.card_on_file, false) AS card_on_file,
          u.account_deleted_at,
          COALESCE((to_jsonb(u)->>'operations_suspended')::boolean,false) AS operations_suspended,
          NULLIF(to_jsonb(u)->>'storage_limit_gb','')::numeric AS storage_limit_gb,
          COALESCE(p.tier, 'FREE') AS tier,
          COALESCE(p.id, u.plan_id, 'free') AS plan_id
        FROM users u
        LEFT JOIN plans p ON p.id = u.plan_id
        WHERE u.id::text = $1
      `,
      [String(decoded.sub)],
    );

    if (result.rowCount === 0) {
      return res.status(401).json({error: 'Invalid user'});
    }

    if (result.rows[0].account_deleted_at) {
      return res.status(401).json({error: 'Account has been deleted'});
    }

    req.user = result.rows[0];
    if (req.user.operations_suspended) {
      return res.status(403).json({error: 'Account access is suspended. Contact support for an access review.'});
    }
    req.auth = {
      userId: String(decoded.sub),
      sessionId: String(decoded.sid || ''),
      email: String(decoded.email || req.user.email),
      jti: decoded.jti ? String(decoded.jti) : '',
      tokenExpiresAt: Number.isFinite(decoded.exp) ? decoded.exp : null,
    };
    next();
  } catch (error) {
    // Token problems carry a client-safe message; anything else (configuration, database) must not leak detail.
    res.status(401).json({error: error instanceof AuthTokenError ? error.message : 'Authentication failed'});
  }
}

function requireFeature(feature) {
  return (req, res, next) => {
    const user = req.user;
    if (!user || !hasFeature(user.tier, feature)) {
      return res.status(403).json({
        error: 'Upgrade required',
        feature,
        currentPlan: user?.tier,
      });
    }
    next();
  };
}

module.exports = {
  AuthTokenError,
  requireAuth,
  requireFeature,
  signAccessToken,
  verifyAccessToken,
};
