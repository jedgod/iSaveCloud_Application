'use strict';
/**
 * Starts the second, disposable API instance (port 4112) for the remote-lock test, against isavecloud_remote_test only.
 * env.cjs loads apps/api/.env.remote-test and nothing else, refuses any other database, and stops every module from loading a .env file.
 * Usage (from apps/api): node scripts/remote-test/start-api.cjs
 */
const { loadRemoteTestEnv } = require('./env.cjs');

const env = loadRemoteTestEnv();
const host = new URL(env.url);
console.log(`[remote-test] API for database ${env.name} as role ${decodeURIComponent(host.username)} on ${host.hostname}:${host.port || 5432}, port ${process.env.PORT}`);
// index.js only starts itself when it is the main module, so start it the same way it does.
require('../../src/index.js').start().catch((error) => {
  console.error('Failed to start the remote test API', error);
  process.exit(1);
});
