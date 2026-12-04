// Runs the existing DB-backed suites (MFA, advanced auth, password recovery, operations) against a throwaway scratch
// database, never the shared test database. Usage: npx jest -c jest.scratch.config.js --runInBand <test files>
const base = require('./jest.config.js');
module.exports = {
  ...base,
  setupFiles: ['<rootDir>/test/helpers/scratch-env.setup.js'],
  globalSetup: '<rootDir>/test/helpers/scratch-global-setup.js',
  globalTeardown: '<rootDir>/test/helpers/scratch-global-teardown.js',
};
