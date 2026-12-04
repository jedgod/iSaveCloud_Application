'use strict';
// IDRIMS R8.4 router (ported from the integration kit's full-router.mjs / router.mjs; hardened where noted). Everything the kit left to the host is
// injected (see integration.js). The router fails closed: a missing integration throws at construction.
//
//   GET  /devices/:id/image                         representative image for the caller's own device (catalog asset or generic)
//   GET  /device-catalog/assets/:key                an APPROVED catalog asset (bytes), any signed-in user
//   GET  /staff/device-catalog                      catalog overview (catalog permission)
//   POST /staff/device-catalog/models               create a model + aliases                      (staff, step-up/MFA, csrf)
//   POST /staff/device-catalog/models/:id/images    STAGE a licensed image                        (staff, step-up/MFA, csrf, upload limit)
//   GET  /staff/device-catalog/images/:id/preview   see a staged image before approving it        (staff)  [added: the kit gave approvers no way to look]
//   POST /staff/device-catalog/images/:id/approval  approve/revoke; approval needs a DIFFERENT staff actor than the uploader
//   POST|GET|DELETE /devices/:id/photos[...]        owner-submitted photos (sanitized derivatives), consent, quota, hold
//
// No remote URL is ever fetched. Licence metadata is an assertion by staff, not proof of legal rights. No manufacturer asset is bundled.
const { normalize, categories, matchDevice } = require('./match');
const { sanitizeImage, licenseFields, decodeUpload } = require('./media');

const ASSET_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/;
const NUMERIC_ID = /^\d{1,18}$/;
const PUBLIC_CODES = new Set([400, 401, 403, 404, 409, 413, 415, 422, 423, 429, 503]);
const bad = (code, status = 400) => Object.assign(new Error(code), { status, code });

function createFullRouter(deps) {
  const { Router, db, authenticate, staff, stepUp, csrf, audit, findOwnedDevice, principal, sharp, uploadLimit, photoPolicy, scanUpload } = deps;
  for (const fn of [Router, authenticate, staff, stepUp, csrf, audit, findOwnedDevice, principal, sharp, uploadLimit, photoPolicy, scanUpload]) {
    if (typeof fn !== 'function') throw new Error('Missing required integration');
  }
  if (!db || typeof db.query !== 'function' || typeof db.connect !== 'function') throw new Error('Missing required integration');

  const router = Router();
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
  const admin = [authenticate, staff];
  const mutate = [...admin, stepUp, csrf];
  const actor = (req) => String(principal(req));
  const tx = async (fn) => {
    const client = await db.connect();
    try { await client.query('BEGIN'); const value = await fn(client); await client.query('COMMIT'); return value; }
    catch (error) { await client.query('ROLLBACK').catch(() => {}); throw error; }
    finally { client.release(); }
  };
  const noStore = (res) => res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });

  // ---- representative image for a device the caller owns ---------------------------------------------------------------------------------
  router.get('/devices/:id/image', authenticate, wrap(async (req, res) => {
    const device = await findOwnedDevice(req, req.params.id);
    if (!device) return res.sendStatus(404);
    let image = await matchDevice(db, device);
    // Registration keeps both a model number (SM-A037U) and a model name; try the other one before settling for the generic illustration.
    if (image.kind === 'generic' && device.alternateModel) image = await matchDevice(db, { ...device, model: device.alternateModel });
    res.set('Cache-Control', 'private, no-store').json(image);
  }));

  // ---- catalog administration -------------------------------------------------------------------------------------------------------------
  router.get('/staff/device-catalog', ...admin, wrap(async (_req, res) => {
    const [models, unrecognized, images, legacy] = await Promise.all([
      db.query('SELECT * FROM idrims.models ORDER BY id DESC LIMIT 200'),
      db.query('SELECT * FROM idrims.unrecognized ORDER BY hits DESC LIMIT 200'),
      db.query('SELECT id, model_id, color, asset_key, license, source, license_reference, approved, approved_by FROM idrims.images ORDER BY id DESC LIMIT 200'),
      db.query(`SELECT count(*)::int AS n FROM idrims.images i WHERE i.approved AND NOT EXISTS (SELECT 1 FROM idrims.media m WHERE m.kind = 'catalog' AND m.id::text || '.webp' = i.asset_key)`),
    ]);
    res.set('Cache-Control', 'no-store').json({ models: models.rows, unrecognized: unrecognized.rows, images: images.rows, legacyUnservable: legacy.rows[0].n });
  }));

  router.post('/staff/device-catalog/models', ...mutate, wrap(async (req, res) => {
    const manufacturer = normalize(req.body?.manufacturer);
    const model = normalize(req.body?.model);
    const category = req.body?.category;
    const aliases = [...new Set([model, ...(Array.isArray(req.body?.aliases) ? req.body.aliases.slice(0, 50).map(normalize) : [])])].filter(Boolean);
    if (!manufacturer || !model || !categories.has(category)) throw bad('INVALID_MODEL');
    try {
      const created = await tx(async (client) => {
        const { rows: [row] } = await client.query('INSERT INTO idrims.models(manufacturer, model, category) VALUES($1,$2,$3) RETURNING id', [manufacturer, model, category]);
        for (const alias of aliases) await client.query('INSERT INTO idrims.aliases(manufacturer, identifier, model_id) VALUES($1,$2,$3)', [manufacturer, alias, row.id]);
        await audit(client, req, 'DEVICE_CATALOG_MODEL_CREATED', String(row.id));
        return row;
      });
      res.status(201).json(created);
    } catch (error) {
      if (error.code === '23505') throw bad('MODEL_EXISTS', 409);
      throw error;
    }
  }));

  router.post('/staff/device-catalog/models/:id/images', ...mutate, uploadLimit, wrap(async (req, res) => {
    if (!NUMERIC_ID.test(req.params.id)) throw bad('INVALID_MODEL');
    const [source, license, reference] = licenseFields(req.body);
    const bytes = decodeUpload(req.body.base64);
    if (!(await scanUpload(req, res, bytes, 'device-catalog/image'))) return; // refused: the response has been sent
    const image = await sanitizeImage(deps.sharp, bytes);
    const color = normalize(req.body.color);
    await tx(async (client) => {
      const model = await client.query('SELECT 1 FROM idrims.models WHERE id = $1', [req.params.id]);
      if (!model.rowCount) throw bad('MODEL_NOT_FOUND', 404);
      await client.query(
        `INSERT INTO idrims.media(id, kind, model_id, color, mime, bytes, sha256, source, license, license_reference, created_by) VALUES($1,'catalog',$2,$3,'image/webp',$4,$5,$6,$7,$8,$9)`,
        [image.id, req.params.id, color, image.bytes, image.sha256, source, license, reference, actor(req)]);
      // Replacing an image un-approves the slot until a different staff actor approves the new one. The previous bytes stay (see purgeOrphanedCatalogMedia).
      await client.query(
        `INSERT INTO idrims.images(model_id, color, asset_key, license, source, license_reference, content_hash, approved) VALUES($1,$2,$3,$4,$5,$6,$7,false)
         ON CONFLICT(model_id, color) DO UPDATE SET asset_key = excluded.asset_key, license = excluded.license, source = excluded.source, license_reference = excluded.license_reference,
           content_hash = excluded.content_hash, approved = false, approved_by = NULL`,
        [req.params.id, color, `${image.id}.webp`, license, source, reference, image.sha256]);
      await audit(client, req, 'CATALOG_IMAGE_STAGED', image.id);
    });
    res.status(201).json({ id: image.id });
  }));

  router.get('/staff/device-catalog/images/:id/preview', ...admin, wrap(async (req, res) => {
    if (!NUMERIC_ID.test(req.params.id)) throw bad('INVALID_IMAGE');
    const found = await db.query(`SELECT m.bytes FROM idrims.images i JOIN idrims.media m ON m.kind = 'catalog' AND m.id::text || '.webp' = i.asset_key WHERE i.id = $1`, [req.params.id]);
    if (!found.rowCount) return res.sendStatus(404);
    noStore(res).type('image/webp').send(found.rows[0].bytes);
  }));

  router.post('/staff/device-catalog/images/:id/approval', ...mutate, wrap(async (req, res) => {
    if (!NUMERIC_ID.test(req.params.id) || typeof req.body?.approved !== 'boolean') throw bad('INVALID_APPROVAL');
    const changed = await tx(async (client) => {
      // Approval needs the licence reference, the stored bytes to match the staged hash, and an approver who is NOT the uploader. Revoking is always allowed.
      const result = await client.query(
        `UPDATE idrims.images i SET approved = $2, approved_by = $3
          WHERE i.id = $1 AND ($2 = false OR (i.license_reference IS NOT NULL AND EXISTS (
            SELECT 1 FROM idrims.media m WHERE m.kind = 'catalog' AND m.id::text || '.webp' = i.asset_key AND m.created_by <> $3 AND m.sha256 = i.content_hash)))
          RETURNING i.id`, [req.params.id, req.body.approved, actor(req)]);
      if (result.rowCount) await audit(client, req, 'CATALOG_IMAGE_APPROVAL', `${req.params.id}:${req.body.approved ? 'approved' : 'revoked'}`);
      return result.rowCount;
    });
    res.sendStatus(changed ? 204 : 409);
  }));

  router.get('/device-catalog/assets/:key', authenticate, wrap(async (req, res) => {
    if (!ASSET_KEY.test(req.params.key)) return res.sendStatus(404);
    const found = await db.query(`SELECT m.bytes FROM idrims.media m JOIN idrims.images i ON i.asset_key = m.id::text || '.webp' WHERE i.approved AND m.kind = 'catalog' AND i.asset_key = $1`, [req.params.key]);
    if (!found.rowCount) return res.sendStatus(404);
    noStore(res).type('image/webp').send(found.rows[0].bytes);
  }));

  // ---- owner-submitted photos ---------------------------------------------------------------------------------------------------------------
  router.post('/devices/:id/photos', authenticate, stepUp, csrf, uploadLimit, wrap(async (req, res) => {
    if (!(await findOwnedDevice(req, req.params.id))) return res.sendStatus(404);
    if (req.body?.consent !== true) throw bad('CONSENT_REQUIRED');
    const bytes = decodeUpload(req.body.base64);
    if (!(await scanUpload(req, res, bytes, 'devices/photos'))) return;
    const image = await sanitizeImage(sharp, bytes);
    await tx(async (client) => {
      await photoPolicy(client, req, req.params.id, 'upload', image.bytes.length);
      await client.query(
        `INSERT INTO idrims.media(id, kind, device_id, owner_id, mime, bytes, sha256, created_by) VALUES($1,'ownership',$2,$3,'image/webp',$4,$5,$3)`,
        [image.id, req.params.id, actor(req), image.bytes, image.sha256]);
      await audit(client, req, 'DEVICE_PHOTO_CREATED', image.id);
    });
    res.status(201).json({ id: image.id, kind: 'owner_submitted_photo' });
  }));

  router.get('/devices/:id/photos', authenticate, wrap(async (req, res) => {
    if (!(await findOwnedDevice(req, req.params.id))) return res.sendStatus(404);
    const found = await db.query(`SELECT id, sha256, created_at FROM idrims.media WHERE kind = 'ownership' AND device_id = $1 AND owner_id = $2 ORDER BY created_at DESC LIMIT 100`, [req.params.id, actor(req)]);
    res.set('Cache-Control', 'no-store').json(found.rows);
  }));

  router.get('/devices/:id/photos/:photo', authenticate, wrap(async (req, res) => {
    if (!(await findOwnedDevice(req, req.params.id))) return res.sendStatus(404);
    if (!/^[0-9a-f-]{36}$/.test(req.params.photo)) return res.sendStatus(404);
    const found = await tx(async (client) => {
      const row = await client.query(`SELECT bytes FROM idrims.media WHERE id = $1 AND device_id = $2 AND owner_id = $3 AND kind = 'ownership'`, [req.params.photo, req.params.id, actor(req)]);
      if (row.rowCount) await audit(client, req, 'DEVICE_PHOTO_READ', req.params.photo);
      return row;
    });
    if (!found.rowCount) return res.sendStatus(404);
    noStore(res).type('image/webp').send(found.rows[0].bytes);
  }));

  router.delete('/devices/:id/photos/:photo', authenticate, stepUp, csrf, wrap(async (req, res) => {
    if (!(await findOwnedDevice(req, req.params.id))) return res.sendStatus(404);
    if (!/^[0-9a-f-]{36}$/.test(req.params.photo)) return res.sendStatus(404);
    const removed = await tx(async (client) => {
      await photoPolicy(client, req, req.params.id, 'delete', 0, req.params.photo);
      const row = await client.query(`DELETE FROM idrims.media WHERE id = $1 AND device_id = $2 AND owner_id = $3 AND kind = 'ownership'`, [req.params.photo, req.params.id, actor(req)]);
      if (row.rowCount) await audit(client, req, 'DEVICE_PHOTO_DELETED', req.params.photo);
      return row.rowCount;
    });
    res.sendStatus(removed ? 204 : 404);
  }));

  // Raw error details are never sent: a public code for refusals the caller can act on, a generic message for everything else.
  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number(error?.status);
    if (PUBLIC_CODES.has(status) && typeof error.code === 'string') return res.status(status).json({ code: error.code });
    console.error(`[idrims] ${String(error?.message || error).slice(0, 200)}`);
    return res.status(503).json({ code: 'IDRIMS_UNAVAILABLE' });
  });

  return router;
}

/**
 * Call once after a successful registration (never on image reads). Only model metadata is passed: manufacturer, model, category. Never a serial or IMEI.
 * The counts are registration REPORTS, not unique devices.
 */
async function recordUnrecognized(db, device) {
  const manufacturer = normalize(device.manufacturer);
  const identifier = normalize(device.model);
  const category = categories.has(device.category) ? device.category : 'unknown';
  if (!manufacturer || !identifier) return;
  await db.query(
    `INSERT INTO idrims.unrecognized(manufacturer, identifier, category) SELECT $1,$2,$3 WHERE NOT EXISTS (SELECT 1 FROM idrims.aliases WHERE manufacturer = $1 AND identifier = $2)
     ON CONFLICT(manufacturer, identifier, category) DO UPDATE SET hits = idrims.unrecognized.hits + 1, last_seen = now()`, [manufacturer, identifier, category]);
}

/**
 * Retention for replaced catalog bytes: catalog media that no image row points to any more, older than `days`. Opt-in from the server's maintenance timer.
 * Returns the number of rows removed.
 */
async function purgeOrphanedCatalogMedia(db, { days }) {
  const n = Number(days);
  if (!Number.isFinite(n) || n < 1) throw new Error('retention days must be at least 1');
  const result = await db.query(
    `DELETE FROM idrims.media m WHERE m.kind = 'catalog' AND m.created_at < now() - make_interval(days => $1::int)
       AND NOT EXISTS (SELECT 1 FROM idrims.images i WHERE i.asset_key = m.id::text || '.webp')`, [Math.floor(n)]);
  return result.rowCount;
}

module.exports = { createFullRouter, recordUnrecognized, purgeOrphanedCatalogMedia, ASSET_KEY };
