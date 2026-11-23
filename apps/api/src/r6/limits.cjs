'use strict';
/**
 * Shared (multi-replica) rate limiting for the R6 endpoints. The default limiter keeps its counters in PostgreSQL, so every API
 * replica sees the same counts; createRedisLimiter adapts a Redis client when one is available. Both FAIL CLOSED: if the limiter
 * cannot be reached the request is refused with 503, never allowed through.
 */
const crypto = require('node:crypto');
const fail = (status, code, message) => Object.assign(new Error(message || code), { status, code });
const bucketKey = (key) => crypto.createHash('sha256').update(String(key)).digest('hex');

function createPgLimiter(pool) {
  return {
    async consume(key, { limit, windowSeconds }) {
      const r = await pool.query(
        `INSERT INTO r6_rate_limits(key, window_start, count)
         VALUES ($1, to_timestamp(floor(extract(epoch from now()) / $2::int) * $2::int), 1)
         ON CONFLICT (key, window_start) DO UPDATE SET count = r6_rate_limits.count + 1
         RETURNING count`,
        [bucketKey(key), windowSeconds]);
      const count = Number(r.rows[0].count);
      return { allowed: count <= limit, count, remaining: Math.max(0, limit - count) };
    },
    async count(key, { windowSeconds }) {
      const r = await pool.query(
        `SELECT count FROM r6_rate_limits WHERE key = $1 AND window_start = to_timestamp(floor(extract(epoch from now()) / $2::int) * $2::int)`,
        [bucketKey(key), windowSeconds]);
      return r.rowCount ? Number(r.rows[0].count) : 0;
    },
    async purge() { await pool.query(`DELETE FROM r6_rate_limits WHERE window_start < now() - interval '1 hour'`); },
  };
}

// `client` needs incr(key), expire(key, seconds) and get(key) (node-redis / ioredis both provide them).
function createRedisLimiter(client, { prefix = 'r6:' } = {}) {
  return {
    async consume(key, { limit, windowSeconds }) {
      const window = Math.floor(Date.now() / 1000 / windowSeconds);
      const k = `${prefix}${bucketKey(key)}:${window}`;
      const count = Number(await client.incr(k));
      if (count === 1) await client.expire(k, windowSeconds * 2);
      return { allowed: count <= limit, count, remaining: Math.max(0, limit - count) };
    },
    async count(key, { windowSeconds }) {
      const window = Math.floor(Date.now() / 1000 / windowSeconds);
      return Number((await client.get(`${prefix}${bucketKey(key)}:${window}`)) || 0);
    },
    async purge() {},
  };
}

// Express middleware factory. keysOf(req) returns one or more bucket keys; every key must have room.
function rateLimit({ limiter, limit, windowSeconds = 60, keysOf }) {
  if (!limiter || typeof limiter.consume !== 'function') throw new Error('R6 rate limiter required');
  return async (req, _res, next) => {
    try {
      for (const key of keysOf(req)) {
        const result = await limiter.consume(key, { limit, windowSeconds });
        if (!result || result.allowed !== true) return next(fail(429, 'DEVICE_RATE_LIMITED', 'Too many requests; try again shortly'));
      }
      return next();
    } catch (error) {
      if (error.code === 'DEVICE_RATE_LIMITED') return next(error);
      return next(fail(503, 'DEVICE_RATE_LIMIT_UNAVAILABLE', 'Rate limiting is unavailable, so the request was refused'));
    }
  };
}

module.exports = { createPgLimiter, createRedisLimiter, rateLimit };
