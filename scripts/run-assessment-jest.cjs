const path = require('node:path');
const {createRequire} = require('node:module');
const api = path.resolve(__dirname, '../apps/api');
const apiRequire = createRequire(path.join(api, 'package.json'));
apiRequire('dotenv').config({path: path.join(api, '.env.test'), quiet: true});
apiRequire('jest').run([
  'test/r7-policy.unit.test.js',
  'test/device-registration.integration.test.js',
  'test/v90-device-registration-duplicates.integration.test.js',
  '--runInBand', '--config', JSON.stringify({rootDir: api, testEnvironment: 'node', testTimeout: 60000,
    transform: {'^.+\\.[cm]?jsx?$': [require.resolve('babel-jest'), {babelrc: false, configFile: false,
      presets: [[require.resolve('@babel/preset-env'), {targets: {node: 'current'}, modules: 'commonjs'}]]}]},
    transformIgnorePatterns: ['node_modules/(?!(@scure|@noble|@otplib|otplib)/)'],
  }),
]);
