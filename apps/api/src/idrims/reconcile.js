'use strict';
// IDRIMS R8.4: reconciliation of legacy approved catalog assets. A row in idrims.images that was approved before the catalog kept image bytes in
// idrims.media has an asset_key but no stored file, so it cannot be served and devices fall back to the generic illustration. This brings such a row in:
//   * the file named by asset_key is read from a directory the operator names (never from a URL, never outside that directory)
//   * it goes through the SAME sanitizer as an upload (decode, re-encode to WebP, bounded pixels, no metadata)
//   * it is stored as a catalog media row created by "legacy-reconcile" and the slot is set to NOT approved, so it needs approval by a staff member
//     again: the old approval was never evidence about these bytes, and the licence fields are carried over unchanged (an assertion, not proof)
// Default is a dry run. Nothing is deleted.
const fs = require('node:fs');
const path = require('node:path');
const { sanitizeImage } = require('./media');

const LEGACY_KEY = /^[a-zA-Z0-9_-]+\.(png|webp|jpg)$/;

async function reconcileLegacyAssets(db, { dir, apply = false, sharp }) {
  if (!dir) throw new Error('an assets directory is required');
  const root = path.resolve(dir);
  const rows = (await db.query(
    `SELECT i.id, i.model_id, i.color, i.asset_key, i.license, i.source, i.license_reference FROM idrims.images i
      WHERE i.approved AND NOT EXISTS (SELECT 1 FROM idrims.media m WHERE m.kind = 'catalog' AND m.id::text || '.webp' = i.asset_key) ORDER BY i.id`)).rows;
  const report = { found: rows.length, imported: 0, missing: [], refused: [], dryRun: !apply };
  for (const row of rows) {
    if (!LEGACY_KEY.test(row.asset_key)) { report.refused.push({ id: String(row.id), reason: 'asset_key is not a plain file name' }); continue; }
    const file = path.resolve(root, row.asset_key);
    if (path.dirname(file) !== root) { report.refused.push({ id: String(row.id), reason: 'outside the assets directory' }); continue; }
    let bytes;
    try { bytes = fs.readFileSync(file); } catch { report.missing.push({ id: String(row.id), assetKey: row.asset_key }); continue; }
    let image;
    try { image = await sanitizeImage(sharp, bytes); } catch (error) { report.refused.push({ id: String(row.id), reason: error.code || 'invalid image' }); continue; }
    if (!apply) { report.imported += 1; continue; }
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `INSERT INTO idrims.media(id, kind, model_id, color, mime, bytes, sha256, source, license, license_reference, created_by) VALUES($1,'catalog',$2,$3,'image/webp',$4,$5,$6,$7,$8,'legacy-reconcile')`,
        [image.id, row.model_id, row.color, image.bytes, image.sha256, row.source || 'legacy', row.license || 'legacy', row.license_reference || 'legacy-unverified']);
      await client.query(`UPDATE idrims.images SET asset_key = $2, content_hash = $3, license_reference = COALESCE(license_reference, 'legacy-unverified'), approved = false, approved_by = NULL WHERE id = $1`,
        [row.id, `${image.id}.webp`, image.sha256]);
      await client.query(
        `INSERT INTO device_audit_logs (id, "userId", "deviceId", action, severity, metadata) VALUES (gen_random_uuid()::text, 'system', NULL, 'CATALOG_LEGACY_ASSET_RECONCILED', 'INFO', $1::jsonb)`,
        [JSON.stringify({ imageId: String(row.id), previousKey: row.asset_key, sha256: image.sha256 })]).catch(() => undefined);
      await client.query('COMMIT');
      report.imported += 1;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      report.refused.push({ id: String(row.id), reason: 'database error' });
    } finally { client.release(); }
  }
  return report;
}

module.exports = { reconcileLegacyAssets };
