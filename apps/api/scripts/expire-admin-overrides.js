#!/usr/bin/env node
'use strict';
/**
 * Close expired administrative plan overrides (see lib/billing-reconcile.js: expireAdminOverrides).
 * Accounts with no provider relationship return to the free plan; accounts with a provider subscription are left to
 * reconciliation, which re-reads provider state.
 *
 *   node scripts/expire-admin-overrides.js            # DRY RUN: lists overrides that have expired, changes nothing
 *   node scripts/expire-admin-overrides.js --apply    # applies the changes in one transaction
 *
 * Intended to run on a schedule (e.g. hourly via PM2 cron, like mfa-challenge-cleanup). Uses DATABASE_URL.
 */
const path = require('path');
require('dotenv').config({path: path.resolve(__dirname, '../.env')});
const {pool} = require('../src/db');
const {expireAdminOverrides} = require('../src/lib/billing-reconcile');

(async () => {
  const apply = process.argv.includes('--apply');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await expireAdminOverrides(client);
    if (apply) {
      await client.query('COMMIT');
      console.log(`applied: closed ${result.closed} override(s), downgraded ${result.downgraded.length} account(s)`);
    } else {
      await client.query('ROLLBACK');
      console.log(`dry run: ${result.closed} expired override(s), ${result.downgraded.length} account(s) would be downgraded (nothing changed; use --apply)`);
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('FAILED:', error.message);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
  }
})();
