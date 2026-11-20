'use strict';
/**
 * Small in-memory sliding-window limiter for sensitive operations, keyed by account AND by client IP.
 *
 * Scope/limits (be explicit): state is per process. The API runs as a single PM2 instance today; with several
 * instances each would enforce its own window, so move to a shared store (e.g. Redis) before scaling out.
 * The existing global limiter in index.js still covers anonymous auth endpoints; this one covers authenticated staff
 * and account operations where the actor is known.
 */
const buckets = new Map();
const MAX_KEYS = 20000;

function prune(now) {
  if (buckets.size < MAX_KEYS) return;
  for (const [key, entry] of buckets) if (entry.resetAt <= now) buckets.delete(key);
  if (buckets.size >= MAX_KEYS) buckets.clear(); // memory safety valve: fail open on the limiter, never on auth
}

/** @returns {{allowed:boolean, retryAfterSeconds:number}} */
function hit(key, {max, windowMs}, now = Date.now()) {
  prune(now);
  const entry = buckets.get(key);
  if (!entry || entry.resetAt <= now) {
    buckets.set(key, {count: 1, resetAt: now + windowMs});
    return {allowed: true, retryAfterSeconds: 0};
  }
  entry.count += 1;
  if (entry.count > max) return {allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000))};
  return {allowed: true, retryAfterSeconds: 0};
}

/** Both keys are counted; either exceeding blocks. ipMultiplier lets several staff share an office NAT. */
function checkActorAndIp({name, actorId, ip, max, windowMs, ipMultiplier = 4}, now = Date.now()) {
  const byActor = hit(`${name}:actor:${actorId || 'anonymous'}`, {max, windowMs}, now);
  const byIp = hit(`${name}:ip:${ip || 'unknown'}`, {max: max * ipMultiplier, windowMs}, now);
  if (!byActor.allowed) return {...byActor, scope: 'account'};
  if (!byIp.allowed) return {...byIp, scope: 'ip'};
  return {allowed: true, retryAfterSeconds: 0, scope: null};
}

function resetRateLimits() {
  buckets.clear();
}

module.exports = {checkActorAndIp, hit, resetRateLimits};
