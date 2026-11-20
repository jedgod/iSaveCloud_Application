#!/usr/bin/env node
'use strict';
/** Delete deny-list rows for tokens that have expired anyway. Safe to run on a schedule (e.g. hourly). Uses DATABASE_URL. */
const path = require('path');
require('dotenv').config({path: path.resolve(__dirname, '../.env')});
const {pool} = require('../src/db');
const {purgeExpiredRevokedTokens} = require('../src/lib/token-revocation');

(async () => {
  try {
    const result = await purgeExpiredRevokedTokens(pool);
    console.log(`purged ${result.purged} expired revoked-token row(s)`);
  } catch (error) {
    console.error('FAILED:', error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
