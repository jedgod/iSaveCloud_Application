module.exports = {
  testEnvironment: 'node',
  clearMocks: true,
  restoreMocks: true,
  testTimeout: 30000,
  setupFiles: ['<rootDir>/test/env.setup.js'],
  // otplib's Scure/Noble plugins ship as ESM-only packages; transform them
  // instead of leaving them in Jest's default node_modules ignore list.
  transformIgnorePatterns: ['node_modules/(?!(@scure|@noble|@otplib|otplib)/)'],
};
