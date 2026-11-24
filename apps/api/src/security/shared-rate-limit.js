'use strict';
const crypto = require('crypto');
const schema = `CREATE TABLE IF NOT EXISTS api_rate_limits (key TEXT NOT NULL, window_start TIMESTAMPTZ NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(key,window_start))`;
async function ensureRateLimitSchema(pool) { await pool.query(schema); }
function createSharedRateLimiter({pool, windowMs, max, keyFn, match}) {
  return async (req, res, next) => {
    if (match && !match(req)) return next();
    try {
      const path = req.path.toLowerCase().replace(/^\/api\/v1\//, '/api/').replace(/\/+$/, '');
      const seconds = Math.max(1, Math.ceil(windowMs / 1000));
      const keys = [`ip:${keyFn(req)}:${path}`];
      if (path.includes('/auth/') && typeof req.body?.email === 'string') keys.push(`account:${req.body.email.trim().toLowerCase().slice(0,254)}:${path}`);
      for (const value of keys) {
        const key = crypto.createHash('sha256').update(value).digest('hex');
        const result = await pool.query(`INSERT INTO api_rate_limits(key,window_start,count) VALUES($1,to_timestamp(floor(extract(epoch from now())/$2::int)*$2::int),1) ON CONFLICT(key,window_start) DO UPDATE SET count=api_rate_limits.count+1 RETURNING count`, [key, seconds]);
        if (Number(result.rows[0].count) > max) { res.setHeader('Retry-After', String(seconds)); return res.status(429).json({error: 'Too many requests. Try again shortly.'}); }
      }
      return next();
    } catch { return res.status(503).json({code: 'RATE_LIMIT_UNAVAILABLE', error: 'Request protection is temporarily unavailable.'}); }
  };
}
module.exports = {createSharedRateLimiter, ensureRateLimitSchema};
