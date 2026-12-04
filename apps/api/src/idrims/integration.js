'use strict';
// IDRIMS R8.4: wires the catalog router to this repository's own building blocks. Nothing here is new security logic: it adapts the existing
// authentication, permission, step-up, audit, malware-scan and rate-limit pieces to the shapes the kit's router expects.
const express = require('express');
const sharp = require('sharp');
const { pool } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { requirePermission } = require('../security/operations-permissions');
const { requireRecentAuthentication } = require('../lib/recent-auth');
const { recordSecurityEvent } = require('../lib/security-audit');
const { allowUpload } = require('../lib/upload-scan-guard');
const { createSharedRateLimiter, ensureRateLimitSchema } = require('../security/shared-rate-limit');
const { createFullRouter } = require('./router');
const { createPhotoPolicy } = require('./photo-policy');

const UPLOAD_JSON_BYTES = 7 * 1024 * 1024; // JSON limit for the two upload routes only (base64 of a 5 MiB image is about 6.7 MiB)
const UPLOAD_PATH = /^\/(?:api(?:\/v1)?)?\/(?:staff\/device-catalog\/models\/\d+\/images|devices\/[^/]+\/photos)\/?$/i;

const compose = (...middlewares) => (req, res, next) => {
  let index = 0;
  const step = (error) => {
    if (error) return next(error);
    const middleware = middlewares[index++];
    if (!middleware) return next();
    try { return middleware(req, res, step); } catch (thrown) { return next(thrown); }
  };
  step();
};

/** The id of the authenticated account; empty means "not authenticated" and every caller refuses. */
function principal(req) {
  const id = String(req.auth?.userId || '');
  if (!id) throw Object.assign(new Error('UNAUTHENTICATED'), { status: 401, code: 'UNAUTHENTICATED' });
  return id;
}

/** Staff catalog mutations need an MFA verification within the last five minutes on top of the standard step-up (same rule as department permissions). */
async function requireFreshMfa(req, res, next) {
  try {
    const row = (await pool.query(`SELECT mfa_verified_at FROM auth_sessions WHERE id = $1 AND "userId" = $2 AND revoked_at IS NULL AND expires_at > NOW()`, [req.auth?.sessionId, principal(req)])).rows[0];
    const at = new Date(row?.mfa_verified_at || 0).getTime();
    if (!Number.isFinite(at) || at > Date.now() || Date.now() - at > 5 * 60 * 1000) return res.status(403).json({ code: 'MFA_STEP_UP_REQUIRED', error: 'Verify MFA to change the device catalog.' });
    return next();
  } catch { return res.status(503).json({ code: 'STEP_UP_UNAVAILABLE' }); }
}

/** The API authenticates with a Bearer token only. A request that carries no Authorization header relies on ambient credentials, which is exactly what CSRF abuses. */
function csrf(req, res, next) {
  if (!/^Bearer\s+\S+/.test(String(req.headers.authorization || ''))) return res.status(403).json({ code: 'CSRF_REQUIRED' });
  return next();
}

/** Maps a devices row to what matching needs. manufacturer/model come from registration (brand, model number); the colour is the owner's declaration. */
function deviceIdentity(row) {
  if (!row) return null;
  // Rows can arrive with snake_case or camelCase keys depending on which query layer produced them.
  const modelNumber = row.model_number ?? row.modelNumber ?? null;
  const type = String(row.type || '').toLowerCase();
  const os = String(row.os_family ?? row.osFamily ?? '').toLowerCase();
  const brand = String(row.brand || '').toLowerCase();
  let category = 'unknown';
  if (type === 'tablet') category = 'tablet';
  else if (type === 'laptop') category = 'laptop';
  else if (type === 'desktop' || type === 'computer') category = 'desktop';
  else if (/ios|iphone/.test(os) || brand === 'apple') category = 'iphone';
  else if (/android/.test(os) || type === 'phone') category = 'android';
  return {
    id: row.id,
    manufacturer: row.brand || null,
    model: modelNumber || row.model || null,
    alternateModel: modelNumber && row.model && row.model !== modelNumber ? row.model : null,
    confirmedColor: row.color || null,
    category,
  };
}

async function findOwnedDevice(req, id) {
  if (typeof id !== 'string' || !id || id.length > 100) return null;
  const row = (await pool.query(`SELECT id, type, model, brand, model_number, os_family, color FROM devices WHERE id = $1 AND "userId" = $2`, [id, principal(req)])).rows[0];
  return deviceIdentity(row);
}

function createUploadLimit() {
  const limiter = createSharedRateLimiter({
    pool, windowMs: 60_000, max: Math.max(2, Number(process.env.IDRIMS_UPLOAD_RATE_LIMIT_PER_MINUTE || 10)), keyFn: (req) => String(req.auth?.userId || req.ip || 'unknown'),
  });
  let ready;
  return async (req, res, next) => {
    const declared = req.headers['content-length'];
    if (declared !== undefined && (!/^\d+$/.test(String(declared)) || Number(declared) > UPLOAD_JSON_BYTES + 4096)) return res.status(413).json({ code: 'PAYLOAD_TOO_LARGE' });
    try { ready = ready || ensureRateLimitSchema(pool); await ready; } catch { return res.status(503).json({ code: 'RATE_LIMIT_UNAVAILABLE' }); }
    return limiter(req, res, next);
  };
}

function createIdrimsRouter() {
  const photoPolicy = createPhotoPolicy({ principal });
  return createFullRouter({
    Router: express.Router,
    db: pool,
    authenticate: requireAuth,
    staff: requirePermission(pool, 'catalog'),
    stepUp: (req, res, next) => (/^\/staff\//.test(req.path) ? compose(requireRecentAuthentication, requireFreshMfa)(req, res, next) : requireRecentAuthentication(req, res, next)),
    csrf,
    audit: (client, req, action, subject) => recordSecurityEvent(client, {
      userId: principal(req), deviceId: /^\/devices\//.test(req.path) ? req.params.id : null, action, severity: 'INFO', metadata: { subject },
    }, { strict: true }),
    findOwnedDevice,
    principal,
    sharp,
    uploadLimit: createUploadLimit(),
    photoPolicy,
    scanUpload: (req, res, buffer, route) => allowUpload({ buffer, userId: principal(req), req, res, pool, route, mime: 'application/octet-stream' }),
  });
}

module.exports = { createIdrimsRouter, deviceIdentity, UPLOAD_JSON_BYTES, UPLOAD_PATH, principal, requireFreshMfa, csrf };
