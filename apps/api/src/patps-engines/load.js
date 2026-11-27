'use strict';
// Loads the PATPS engines (SIL, REP, DFE) from their compiled output. The TypeScript sources live in apps/api/engines/src and are built with
// `npm run build:engines` (tsc, strict). A missing build fails closed with a clear message instead of silently disabling a security layer.
const fs = require('fs');
const path = require('path');

const DIST = process.env.PATPS_ENGINES_DIST || path.resolve(__dirname, '../../engines/dist');

function load(relative) {
  const file = path.join(DIST, relative);
  if (!fs.existsSync(`${file}.js`)) throw new Error(`PATPS engines are not built (${relative}). Run "npm run build:engines" in apps/api.`);
  // eslint-disable-next-line global-require, import/no-dynamic-require
  return require(file);
}

module.exports = {
  DIST,
  sil: () => ({policy: load('sil/policy'), service: load('sil/service'), router: load('sil/router'), canonical: load('sil/canonical'), replay: load('sil/replay-guard')}),
  rep: () => ({service: load('rep/service'), rules: load('rep/rules')}),
  dfe: () => ({crypto: load('dfe/crypto'), policy: load('dfe/policy')}),
  arpe: () => ({service: load('arpe/service'), policy: load('arpe/policy')}),
};
