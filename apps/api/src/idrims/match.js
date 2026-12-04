'use strict';
// IDRIMS R8.4: model matching. Ported from the integration kit (api/match.mjs) to CommonJS; behaviour is unchanged except that an approved
// image is only offered when its bytes can actually be served (a legacy "approved" row with no stored media would 404 and look broken).
const normalize = (value) => (typeof value === 'string' ? value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 160) : '');
const categories = new Set(['android', 'iphone', 'tablet', 'laptop', 'desktop', 'unknown']);
function fallback(category) { return { kind: 'generic', assetKey: `${categories.has(category) ? category : 'unknown'}.svg`, representative: true }; }

async function matchDevice(db, device) {
  const brand = normalize(device.manufacturer);
  const model = normalize(device.model);
  const color = normalize(device.confirmedColor);
  if (!brand || !model) return fallback(device.category);
  const { rows } = await db.query(
    `SELECT m.id, m.category, i.asset_key, i.color
       FROM idrims.aliases a
       JOIN idrims.models m ON m.id = a.model_id
       LEFT JOIN LATERAL (
         SELECT asset_key, color FROM idrims.images
          WHERE model_id = m.id AND approved AND (color = '' OR color = $3)
            AND EXISTS (SELECT 1 FROM idrims.media x WHERE x.kind = 'catalog' AND x.id::text || '.webp' = asset_key)
          ORDER BY (color = $3) DESC LIMIT 1) i ON true
      WHERE a.manufacturer = $1 AND a.identifier = $2`,
    [brand, model, color]);
  const row = rows[0];
  if (!row?.asset_key) return fallback(row?.category ?? device.category);
  return { kind: row.color ? 'model_color' : 'model', assetKey: row.asset_key, representative: true, modelId: String(row.id) };
}

module.exports = { normalize, categories, fallback, matchDevice };
