const path = require('path');
const dotenv = require('dotenv');

// Loaded by jest's `setupFiles` before any test file (and therefore before
// `../src/index` and `../src/db`) is required, so DATABASE_URL already
// points at the dedicated test database by the time the app's own `pool`
// is constructed.
dotenv.config({path: path.resolve(__dirname, '../.env.test'), override: true});

process.env.NODE_ENV = 'test';
process.env.LOG_FORMAT = 'off'; // keep the structured request log out of test output (it has its own unit test)
// Registration is throttled per account in production (10/hour); burst tests register many devices for one account.
process.env.DEVICE_REGISTRATION_RATE_LIMIT_PER_HOUR = process.env.DEVICE_REGISTRATION_RATE_LIMIT_PER_HOUR || '1000';

// src/index.js unconditionally reloads apps/api/.env with override:true
// whenever NODE_ENV !== 'production' (a deliberate dev convenience so the
// .env file always wins over ambient shell vars). That would clobber the
// test DATABASE_URL set above the moment the test file requires
// ../src/index. Neutralize further dotenv.config calls for the rest of
// this test run so the test environment stays authoritative; this only
// affects the jest process, never production or normal `npm start`.
dotenv.config = () => ({parsed: {}});
