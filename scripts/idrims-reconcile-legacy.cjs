#!/usr/bin/env node
'use strict';
// Brings legacy approved catalog assets (approved rows with no stored bytes) into the media table. Dry run unless --apply.
//   node scripts/idrims-reconcile-legacy.cjs --assets-dir <folder holding the legacy files> [--apply]
// Uses DATABASE_URL like the API. Refuses to run with NODE_ENV=production unless --i-have-a-backup is also given. Re-staged images are NOT approved:
// a different staff member must approve each one in the admin Device Catalog before any device sees it.
const path = require('path');
const root = path.resolve(__dirname, '..');
require(path.join(root, 'node_modules', 'dotenv')).config({ path: path.join(root, 'apps/api/.env') });
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const dirIndex = args.indexOf('--assets-dir');
const dir = dirIndex >= 0 ? args[dirIndex + 1] : '';
if (!dir) { console.error('usage: node scripts/idrims-reconcile-legacy.cjs --assets-dir <folder> [--apply]'); process.exit(2); }
if (flag('--apply') && process.env.NODE_ENV === 'production' && !flag('--i-have-a-backup')) { console.error('Refusing to change a production database without --i-have-a-backup.'); process.exit(2); }
(async () => {
  const { pool } = require(path.join(root, 'apps/api/src/db'));
  const sharp = require(path.join(root, 'node_modules/sharp'));
  const { reconcileLegacyAssets } = require(path.join(root, 'apps/api/src/idrims/reconcile'));
  try {
    const report = await reconcileLegacyAssets(pool, { dir, apply: flag('--apply'), sharp });
    console.log(JSON.stringify(report, null, 2));
    if (report.dryRun) console.log('Dry run: nothing was changed. Add --apply to import.');
  } finally { await pool.end(); }
})().catch((error) => { console.error('Reconcile failed:', String(error.message || error).slice(0, 200)); process.exit(1); });
