'use strict';
/**
 * Loads apps/api/.env.remote-test into process.env and nothing else, then refuses to continue unless the database is exactly
 * isavecloud_remote_test, reached as role isavecloud_remote_test on this machine. Every remote-test script starts here.
 */
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');

const API = path.resolve(__dirname, '../..');
const NAME = 'isavecloud_remote_test';
const FILE = path.join(API, '.env.remote-test');

function loadRemoteTestEnv() {
  if (!fs.existsSync(FILE)) throw new Error('apps/api/.env.remote-test is missing: run scripts/remote-test/prepare-env.cjs first');
  const values = dotenv.parse(fs.readFileSync(FILE));
  // Nothing inherited from the shell may point the process elsewhere.
  for (const key of ['DATABASE_URL', 'TEST_DATABASE_URL', 'DIRECT_URL', 'SHADOW_DATABASE_URL', 'MDM_SERVICE_URL', 'MDM_SERVICE_SECRET']) delete process.env[key];
  Object.assign(process.env, values);
  const url = new URL(process.env.DATABASE_URL);
  const db = decodeURIComponent(url.pathname.slice(1));
  const user = decodeURIComponent(url.username);
  if (db !== NAME || user !== NAME || !['localhost', '127.0.0.1'].includes(url.hostname)) {
    throw new Error(`Refusing to run: the remote test environment must use database and role ${NAME} on localhost`);
  }
  // src/index.js loads apps/api/.env with override:true outside production/test, which would silently switch this process to the development
  // database. From here on no module may load any .env file: the process only ever holds the remote test values above.
  dotenv.config = () => ({ parsed: {} });
  dotenv.configDotenv = dotenv.config;
  return { url: process.env.DATABASE_URL, name: NAME, values };
}

module.exports = { loadRemoteTestEnv, API, NAME };
