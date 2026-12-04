#!/usr/bin/env node
/**
 * Local development launcher for the MDM service.
 *
 * The service has no .env of its own on a developer machine: it shares the platform database and must verify the
 * platform's access tokens, so DATABASE_URL and JWT_SECRET are read from apps/api/.env (never printed). Values already
 * in the environment win. Everything else gets a local default; production uses its own config and assertProductionConfig.
 *
 *   node scripts/start-local.js          (or: npm run mdm:local from the repo root, or the PM2 app "isavecloud-mdm")
 */
const path = require('node:path');
const fs = require('node:fs');
const dotenv = require('dotenv');

const apiEnvFile = path.resolve(__dirname, '../../apps/api/.env');
const apiEnv = fs.existsSync(apiEnvFile) ? dotenv.parse(fs.readFileSync(apiEnvFile)) : {};

const pick = (name, fallback) => {
  if (process.env[name]) return;
  const value = apiEnv[name] ?? fallback;
  if (value !== undefined) process.env[name] = value;
};

pick('DATABASE_URL');
pick('JWT_SECRET', apiEnv.AUTH_TOKEN_SECRET);
pick('REDIS_URL', 'redis://localhost:6379');
pick('NODE_ENV', 'development');
// 3600 is taken on this machine; apps/web/.env.local points MDM_SERVICE_URL at 3690.
if (!process.env.PORT) process.env.PORT = '3690';
if (!process.env.APP_BASE_URL) process.env.APP_BASE_URL = 'http://localhost:3810';

const missing = ['DATABASE_URL', 'JWT_SECRET'].filter(name => !process.env[name]);
if (missing.length > 0) {
  console.error(`MDM service cannot start: ${missing.join(', ')} not set and not found in ${apiEnvFile}.`);
  process.exit(1);
}

// On this machine the service's node_modules is a junction to an out-of-OneDrive install that leans on the monorepo's
// root node_modules for some transitive packages (e.g. lodash), so add it to the resolution path.
const rootModules = path.resolve(__dirname, '../../node_modules');
process.env.NODE_PATH = [rootModules, process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
require('node:module').Module._initPaths();

process.chdir(path.resolve(__dirname, '..'));
require('ts-node').register({transpileOnly: true, project: path.resolve(__dirname, '../tsconfig.json')});
require('reflect-metadata');
const {createApp} = require('../src/main');

createApp()
  .then(app => app.listen(Number(process.env.PORT)))
  .then(() => console.log(`MDM service listening on http://localhost:${process.env.PORT} (health: /api/mdm/health)`))
  .catch(error => {
    console.error('MDM service failed to start:', error instanceof Error ? error.message : error);
    process.exit(1);
  });
