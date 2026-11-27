module.exports = {
  testEnvironment: 'node',
  clearMocks: true,
  restoreMocks: true,
  testTimeout: 30000,
  setupFiles: ['<rootDir>/test/env.setup.js'],
  // API/global-setup code runs in Node, not React Native. Transform ESM crypto dependencies with a Node target.
  transform: {'^.+\\.[cm]?jsx?$': [require.resolve('babel-jest'), {babelrc:false,configFile:false,
    presets:[[require.resolve('@babel/preset-env'), {targets:{node:'current'},modules:'commonjs'}]]}]},
  // otplib's Scure/Noble plugins ship as ESM-only packages; transform them
  // instead of leaving them in Jest's default node_modules ignore list.
  transformIgnorePatterns: ['node_modules/(?!(@scure|@noble|@otplib|otplib)/)'],
};
