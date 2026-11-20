#!/usr/bin/env node
'use strict';
/**
 * One-time Super Admin bootstrap (two-person approval). See src/lib/admin-bootstrap.js for the full model.
 *
 *   node scripts/bootstrap-super-admin.js create-request --environment <name> --email <target> --reason "<why>"
 *   node scripts/bootstrap-super-admin.js execute        --environment <name> --request <id> [--apply]
 *   node scripts/bootstrap-super-admin.js status         --environment <name>
 *
 * Safety rails:
 *   - Refuses to run unless ADMIN_BOOTSTRAP_ENABLED=true AND ADMIN_BOOTSTRAP_ENVIRONMENT is set AND --environment
 *     matches it exactly (so a command typed in the wrong shell cannot touch another environment).
 *   - `execute` is a DRY RUN unless --apply is given.
 *   - Approvals are NOT arguments: two distinct administrators must approve through the API with fresh MFA; this script
 *     re-validates them from the database inside the transaction.
 *   - Single use: after a successful execution every further attempt is refused. Re-running is harmless.
 *   - No credentials appear here; the database connection comes from DATABASE_URL.
 */
const os = require('os');
const path = require('path');
require('dotenv').config({path: path.resolve(__dirname, '../.env')});

const args = process.argv.slice(2);
const command = args[0];
const arg = name => {
  const i = args.indexOf(name);
  return i > -1 ? args[i + 1] : undefined;
};

function refuse(message) {
  console.error(`REFUSED: ${message}`);
  process.exit(2);
}

(async () => {
  if (String(process.env.ADMIN_BOOTSTRAP_ENABLED || '').toLowerCase() !== 'true') refuse('ADMIN_BOOTSTRAP_ENABLED is not "true" in this environment.');
  const expected = String(process.env.ADMIN_BOOTSTRAP_ENVIRONMENT || '');
  if (!expected) refuse('ADMIN_BOOTSTRAP_ENVIRONMENT is not set.');
  if (arg('--environment') !== expected) refuse(`--environment must equal ADMIN_BOOTSTRAP_ENVIRONMENT ("${expected}").`);

  const {pool} = require('../src/db');
  const lib = require('../src/lib/admin-bootstrap');
  const operator = `${os.userInfo().username}@${os.hostname()}`;
  try {
    if (command === 'create-request') {
      const result = await lib.createBootstrapRequest(pool, {targetEmail: arg('--email'), reason: arg('--reason'), requestedBy: operator});
      console.log(`request created: ${result.requestId} (expires ${new Date(result.expiresAt).toISOString()})`);
      console.log('Share the request id with two distinct administrators; each approves via the API after fresh MFA.');
    } else if (command === 'execute') {
      const requestId = arg('--request');
      if (!requestId) refuse('--request <id> is required.');
      const result = await lib.executeBootstrap(pool, {requestId, dryRun: !args.includes('--apply'), operator});
      if (result.status === 'already_bootstrapped') console.log('already bootstrapped: nothing changed.');
      else if (result.status === 'dry_run') console.log(`dry run OK: would elevate ${result.targetUserId} with approvals ${result.approvers.join(', ')} (use --apply).`);
      else console.log(`executed: ${result.targetUserId} is now Super Admin (approvals ${result.approvers.join(', ')}). Bootstrap is now disabled.`);
    } else if (command === 'status') {
      console.log(`completed: ${await lib.bootstrapCompleted(pool)} | super admin exists: ${await lib.superAdminExists(pool)}`);
    } else {
      refuse('usage: create-request | execute | status (see the header of this file).');
    }
  } catch (error) {
    console.error(`FAILED [${error.code || 'ERROR'}]: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
