const crypto = require('crypto');
const { pool } = require('../db');
const { hasFeature } = require('../billing/plan-access');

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
    const result = await pool.query(
      `
        SELECT
          u.id,
          u.email,
          COALESCE(u.full_name, u.name, u.email) AS full_name,
          COALESCE(u.subscription_status, 'trialing') AS subscription_status,
          u.trial_end,
          COALESCE(p.tier, 'BASIC') AS tier,
          COALESCE(p.id, u.plan_id, 'basic_trial') AS plan_id
        FROM users u
        LEFT JOIN plans p ON p.id = u.plan_id
        WHERE u.id::text = $1
      `,
      [String(decoded.sub)]
    );

    if (result.rowCount === 0) {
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
