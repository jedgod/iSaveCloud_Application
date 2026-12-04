'use strict';
// Copies the browser OCR engine (worker + WebAssembly core) from node_modules into public/tesseract so the app serves it itself.
// The page's Content-Security-Policy only allows scripts from this origin, so the CDN defaults of tesseract.js can never load: every
// scan used to fail with "could not be scanned". The English language data (public/tesseract/lang) is committed; these files are not.
const fs = require('fs');
const path = require('path');
const out = path.join(__dirname, '..', 'public', 'tesseract');
fs.mkdirSync(out, {recursive: true});
const coreDir = path.dirname(require.resolve('tesseract.js-core/package.json'));
const workerDir = path.join(path.dirname(require.resolve('tesseract.js/package.json')), 'dist');
const files = [
  [workerDir, 'worker.min.js'],
  ...fs.readdirSync(coreDir).filter(name => /^tesseract-core.*\.(js|wasm)$/.test(name)).map(name => [coreDir, name]),
];
for (const [dir, name] of files) fs.copyFileSync(path.join(dir, name), path.join(out, name));
console.log(`OCR assets ready: ${files.length} files in public/tesseract`);
