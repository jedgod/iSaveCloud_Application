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

function getSecret() {
  const configured = process.env.JWT_SECRET || process.env.AUTH_TOKEN_SECRET;
  if (!configured) {
    throw new Error('JWT_SECRET is required');
  }
  return configured;
}

function signAccessToken(payload) {
  const body = base64Url(
    JSON.stringify({
      ...payload,
      exp:
        Math.floor(Date.now() / 1000) +
        Number(process.env.ACCESS_TOKEN_TTL_SECONDS || 900),
    }),
  );
  const signature = crypto
    .createHmac('sha256', getSecret())
    .update(body)
    .digest('base64url');
  return `${body}.${signature}`;
}

function verifyAccessToken(token) {
  const parts = String(token || '').split('.');
  const [body, signature] = parts;
  if (parts.length !== 2 || !body || !signature) {
    throw new Error('Invalid token');
  }

  const expected = crypto
    .createHmac('sha256', getSecret())
    .update(body)
    .digest('base64url');

  const expectedBuffer = Buffer.from(expected);
  const actualBuffer = Buffer.from(signature);
  if (
    expectedBuffer.length !== actualBuffer.length ||
    !crypto.timingSafeEqual(expectedBuffer, actualBuffer)
  ) {
    throw new Error('Invalid token signature');
  }

  const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (!Number.isFinite(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) {
    throw new Error('Token expired');
  }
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
      const active = await pool
        .query(
          `SELECT id FROM auth_sessions WHERE id=$1 AND "userId"=$2 AND revoked_at IS NULL AND expires_at>NOW()`,
          [String(decoded.sid), String(decoded.sub)],
        )
        .catch(() => ({rowCount: 0}));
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
    };
    next();
  } catch (error) {
    res.status(401).json({error: error.message || 'Invalid token'});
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
  requireAuth,
  requireFeature,
  signAccessToken,
  verifyAccessToken,
};
