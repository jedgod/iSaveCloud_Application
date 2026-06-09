const crypto = require('crypto');
const { pool } = require('../db');
const { hasFeature } = require('../billing/plan-access');

const DEMO_EMAIL = 'jwonder@isavecloud.com';

function base64Url(input) {
  return Buffer.from(input).toString('base64url');
}

function getSecret() {
  return process.env.JWT_SECRET || process.env.AUTH_TOKEN_SECRET || 'isavecloud-local-dev-secret';
}

function signAccessToken(payload) {
  const body = base64Url(JSON.stringify({
    ...payload,
    exp: Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60,
  }));
  const signature = crypto
    .createHmac('sha256', getSecret())
    .update(body)
    .digest('base64url');
  return `${body}.${signature}`;
}

function verifyAccessToken(token) {
  const [body, signature] = String(token || '').split('.');
  if (!body || !signature) {
    throw new Error('Invalid token');
  }

  const expected = crypto
    .createHmac('sha256', getSecret())
    .update(body)
    .digest('base64url');

  const expectedBuffer = Buffer.from(expected);
  const actualBuffer = Buffer.from(signature);
  if (expectedBuffer.length !== actualBuffer.length || !crypto.timingSafeEqual(expectedBuffer, actualBuffer)) {
    throw new Error('Invalid token signature');
  }

  const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) {
    throw new Error('Token expired');
  }
  return payload;
}

async function requireAuth(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Missing token' });
    }

    const decoded = verifyAccessToken(header.replace('Bearer ', ''));
    await pool
      .query("ALTER TABLE users ADD COLUMN IF NOT EXISTS card_on_file BOOLEAN DEFAULT false")
      .catch(() => {});
    const result = await pool.query(
      `
        SELECT
          u.id,
          u.email,
          COALESCE(u.full_name, u.name, u.email) AS full_name,
          COALESCE(u.subscription_status, 'active') AS subscription_status,
          u.trial_start,
          u.trial_end,
          u.trial_started_at,
          u.trial_expires_at,
          u.revenuecat_customer_id,
          COALESCE(u.card_on_file, false) AS card_on_file,
          COALESCE(p.tier, 'FREE') AS tier,
          COALESCE(p.id, u.plan_id, 'free') AS plan_id
        FROM users u
        LEFT JOIN plans p ON p.id = u.plan_id
        WHERE u.id::text = $1
      `,
      [String(decoded.sub)]
    );

    if (result.rowCount === 0) {
      if (decoded.email === DEMO_EMAIL || decoded.sub === 'local-demo-user') {
        req.user = {
          id: decoded.sub || 'local-demo-user',
          email: DEMO_EMAIL,
          full_name: 'Jerry Wonder',
          subscription_status: 'trialing',
          trial_start: null,
          trial_end: null,
          trial_started_at: null,
          trial_expires_at: null,
          revenuecat_customer_id: null,
          card_on_file: false,
          tier: 'FREE',
          plan_id: 'free',
        };
        return next();
      }

      return res.status(401).json({ error: 'Invalid user' });
    }

    req.user = result.rows[0];
    next();
  } catch (error) {
    res.status(401).json({ error: error.message || 'Invalid token' });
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
