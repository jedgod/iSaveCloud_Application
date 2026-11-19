'use strict';
// Same as test/env.setup.js, but keeps DATABASE_URL/TEST_DATABASE_URL pointed at the scratch database.
const path = require('path');
const dotenv = require('dotenv');
const scratchUrl = process.env.SCRATCH_DATABASE_URL;
if (!scratchUrl) throw new Error('SCRATCH_DATABASE_URL is missing: run via jest.scratch.config.js with --runInBand');
dotenv.config({path: path.resolve(__dirname, '../../.env.test'), override: true});
process.env.DATABASE_URL = scratchUrl;
process.env.TEST_DATABASE_URL = scratchUrl;
process.env.NODE_ENV = 'test';
dotenv.config = () => ({parsed: {}});
