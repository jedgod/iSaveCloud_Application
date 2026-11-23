#!/usr/bin/env node
'use strict';
// Offline check of a checkpoint export: node scripts/verify-checkpoint-export.js export.json   (no database or network needed)
const fs = require('node:fs');
const { verifyExport } = require('../src/r7/checkpoints.cjs');
const file = process.argv[2];
if (!file) { console.error('usage: verify-checkpoint-export.js <export.json>'); process.exit(2); }
const result = verifyExport(JSON.parse(fs.readFileSync(file, 'utf8')));
console.log(JSON.stringify(result, null, 2));
process.exit(result.ok ? 0 : 1);
