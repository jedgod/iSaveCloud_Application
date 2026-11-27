'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const secrets=require('dotenv').parse(fs.readFileSync(path.join(root,'infrastructure/staging/.secrets/staging.env')));
const env={...process.env,NODE_ENV:'test',RUN_DB_TESTS:'1',
  TEST_DATABASE_URL:`postgresql://isave_validation:${encodeURIComponent(secrets.STAGING_DB_PASSWORD)}@127.0.0.1:15432/isavecloud_validation_test`,
  REDIS_URL:`redis://:${encodeURIComponent(secrets.STAGING_REDIS_PASSWORD)}@127.0.0.1:16379/0`};
env.DATABASE_URL=env.TEST_DATABASE_URL;
// Child receives credentials via environment only; no URL or secret is printed or passed in argv.
const child=spawnSync(process.execPath,[path.join(root,'scripts/run-isolated-api-regressions.cjs'),...process.argv.slice(2)],{cwd:root,env,stdio:'inherit'});
process.exitCode=child.status===null?1:child.status;
