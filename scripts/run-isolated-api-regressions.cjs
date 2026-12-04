'use strict';
const path=require('node:path');
const {createRequire}=require('node:module');
const api=path.resolve(__dirname,'../apps/api');
const requireApi=createRequire(path.join(api,'package.json'));
requireApi('dotenv').config({path:path.join(api,'.env.test'),quiet:true});
const url=process.env.TEST_DATABASE_URL;
if(!url||!/(?:test|scratch)/i.test(decodeURIComponent(new URL(url).pathname.slice(1)))) {
  console.error('Refused: TEST_DATABASE_URL must explicitly identify a dedicated test database.');process.exit(2);
}
process.env.NODE_ENV='test';process.env.RUN_DB_TESTS='1';
const files=process.argv.slice(2);
requireApi('jest').run(['--config',path.join(api,'jest.scratch.config.js'),'--runInBand','--ci','--detectOpenHandles',...files]);
