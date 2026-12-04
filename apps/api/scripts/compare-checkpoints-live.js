#!/usr/bin/env node
'use strict';
// Compares an exported checkpoint file with the live audit chain (read-only queries):
//   DATABASE_URL=<staging, read-only role> node scripts/compare-checkpoints-live.js export.json
const fs = require('node:fs');
const { Pool } = require('pg');
const { compareExportToLive } = require('../src/r7/checkpoints.cjs');
(async () => {
  const file = process.argv[2];
  if (!file || !process.env.DATABASE_URL) { console.error('usage: DATABASE_URL=... compare-checkpoints-live.js <export.json>'); process.exit(2); }
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
  try {
    const result = await compareExportToLive(pool, JSON.parse(fs.readFileSync(file, 'utf8')));
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.ok ? 0 : 1;
  } finally { await pool.end(); }
})().catch((e) => { console.error(e.message); process.exit(1); });
