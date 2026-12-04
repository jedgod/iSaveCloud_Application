'use strict';
const { createHash, randomUUID, timingSafeEqual } = require('node:crypto');

// Canonical JSON: keys sorted, so the same data always hashes the same.
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${stable(value[k])}`).join(',')}}`;
  return JSON.stringify(value);
}
const sha256 = (x) => createHash('sha256').update(typeof x === 'string' ? x : stable(x)).digest('hex');
const newId = () => randomUUID();
function safeHexEqual(a, b) {
  if (!/^[a-f0-9]{64}$/i.test(String(a)) || !/^[a-f0-9]{64}$/i.test(String(b))) return false;
  return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}
const httpError = (status, code, message) => Object.assign(new Error(message || code), { status, code });

async function transaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { stable, sha256, newId, safeHexEqual, httpError, transaction };
