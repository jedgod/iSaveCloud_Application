'use strict';
// Single-use TOTP consumption and per-user failure lockout for step-up / sensitive MFA actions.
//  - A code that verified once is recorded (hash only) and refused afterwards, atomically (INSERT ... ON CONFLICT DO NOTHING).
//  - Repeated wrong codes lock the user's step-up for a cool-down, independent of source IP. Lockout is checked BEFORE
//    verification so an attacker cannot keep guessing while locked, and a locked account stays locked even for a right code.
// Fails closed: any database/crypto error is reported as a failure, never as success.
const crypto = require('crypto');
const {pool} = require('../db');

const MAX_FAILURES = () => Math.max(1, Number(process.env.STEP_UP_MAX_FAILURES || 5));
const WINDOW_SECONDS = () => Math.max(1, Number(process.env.STEP_UP_FAILURE_WINDOW_SECONDS || 900));
const LOCK_SECONDS = () => Math.max(1, Number(process.env.STEP_UP_LOCKOUT_SECONDS || 900));
// A code is valid for at most ~90 s (30 s step, +-1); keep the record well beyond that.
const REPLAY_RETENTION_SECONDS = 600;

let schemaReady = null;
function ensureSchema() {
  if (!schemaReady) {
    schemaReady = pool
      .query(`
        CREATE TABLE IF NOT EXISTS user_totp_used_codes (
          user_id TEXT NOT NULL,
          code_hash TEXT NOT NULL,
          used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (user_id, code_hash)
        );
        CREATE TABLE IF NOT EXISTS user_step_up_failures (
          user_id TEXT PRIMARY KEY,
          failures INTEGER NOT NULL DEFAULT 0,
          window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          locked_until TIMESTAMPTZ
        );
      `)
      .catch(error => {
        schemaReady = null;
        throw error;
      });
  }
  return schemaReady;
}

const codeHash = (userId, code) => crypto.createHash('sha256').update(`${userId}:${code}`).digest('hex');

/** Seconds the user must still wait, or 0. Throws on database errors (callers fail closed). */
async function lockoutRemainingSeconds(userId, db = pool) {
  await ensureSchema();
  const result = await db.query(
    `SELECT GREATEST(0, CEIL(EXTRACT(EPOCH FROM (locked_until - NOW()))))::int AS wait FROM user_step_up_failures WHERE user_id = $1`,
    [String(userId)]
  );
  return Number(result.rows[0]?.wait || 0);
}

async function recordFailure(userId, db = pool) {
  await ensureSchema();
  await db.query(
    `
      INSERT INTO user_step_up_failures (user_id, failures, window_started_at)
      VALUES ($1, 1, NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        failures = CASE WHEN user_step_up_failures.window_started_at < NOW() - make_interval(secs => $2)
                        THEN 1 ELSE user_step_up_failures.failures + 1 END,
        window_started_at = CASE WHEN user_step_up_failures.window_started_at < NOW() - make_interval(secs => $2)
                                 THEN NOW() ELSE user_step_up_failures.window_started_at END,
        locked_until = CASE
          WHEN (CASE WHEN user_step_up_failures.window_started_at < NOW() - make_interval(secs => $2)
                     THEN 1 ELSE user_step_up_failures.failures + 1 END) >= $3
          THEN NOW() + make_interval(secs => $4)
          ELSE user_step_up_failures.locked_until END
    `,
    [String(userId), WINDOW_SECONDS(), MAX_FAILURES(), LOCK_SECONDS()]
  );
}

async function clearFailures(userId, db = pool) {
  await db.query(`DELETE FROM user_step_up_failures WHERE user_id = $1`, [String(userId)]);
}

/**
 * Atomically marks this (user, code) as used. Returns true only for the first use inside the retention window.
 */
async function consumeCode(userId, code, db = pool) {
  await ensureSchema();
  await db.query(`DELETE FROM user_totp_used_codes WHERE used_at < NOW() - make_interval(secs => $1)`, [REPLAY_RETENTION_SECONDS]);
  const result = await db.query(
    `INSERT INTO user_totp_used_codes (user_id, code_hash) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
    [String(userId), codeHash(String(userId), code)]
  );
  return result.rowCount === 1;
}

module.exports = {lockoutRemainingSeconds, recordFailure, clearFailures, consumeCode, ensureSchema};
