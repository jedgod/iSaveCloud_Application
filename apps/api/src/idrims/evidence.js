'use strict';
// IDRIMS R8.4: the device-illustration entry in an evidence export. Invoke only inside the authorized evidence workflow. It carries the asset's hash
// (so the report can show which image was used, frozen at the time of the export) but never image bytes and never an owner's private photos.
const { matchDevice } = require('./match');

async function imageEvidence(db, device) {
  let image = await matchDevice(db, device);
  if (image.kind === 'generic' && device.alternateModel) image = await matchDevice(db, { ...device, model: device.alternateModel });
  let contentHash = null;
  if (image.kind !== 'generic') {
    contentHash = (await db.query('SELECT content_hash FROM idrims.images WHERE asset_key = $1 LIMIT 1', [image.assetKey]).catch(() => ({ rows: [] }))).rows[0]?.content_hash ?? null;
  }
  return {
    imageKind: image.kind,
    assetKey: image.assetKey,
    contentHash,
    label: 'Representative catalog illustration — not proof of ownership',
    modelId: image.modelId ?? null,
  };
}

module.exports = { imageEvidence };
