module.exports = {
  testEnvironment: 'node',
  clearMocks: true,
  restoreMocks: true,
  testTimeout: 30000,
  setupFiles: ['<rootDir>/test/env.setup.js'],
  // API/global-setup code runs in Node, not React Native. Transform ESM crypto dependencies with a Node target.
  transform: {'^.+\\.[cm]?[jt]sx?$': [require.resolve('babel-jest'), {babelrc:false,configFile:false,
    presets:[[require.resolve('@babel/preset-env'), {targets:{node:'current'},modules:'commonjs'}], require.resolve('@babel/preset-typescript')]}]},
  // The PATPS engines (apps/api/engines) are TypeScript with vitest-style tests; they run unchanged under Jest through this shim.
  moduleNameMapper: {'^vitest$': '<rootDir>/test/helpers/vitest-shim.js'},
  // otplib's Scure/Noble plugins ship as ESM-only packages; transform them
  // instead of leaving them in Jest's default node_modules ignore list.
  transformIgnorePatterns: ['node_modules/(?!(@scure|@noble|@otplib|otplib)/)'],
};
