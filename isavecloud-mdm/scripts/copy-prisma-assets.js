'use strict';
// tsc emits JavaScript from TypeScript only. The generated Prisma client is already JavaScript (plus the native query engine and schema it needs
// at runtime), so the whole directory is copied next to the compiled code.
const fs = require('fs');
const path = require('path');

const from = path.join(__dirname, '..', 'src', 'generated', 'client');
const to = path.join(__dirname, '..', 'dist', 'generated', 'client');
if (!fs.existsSync(from)) throw new Error('Run `prisma generate` first: src/generated/client does not exist');
fs.rmSync(to, {recursive: true, force: true});
fs.cpSync(from, to, {recursive: true});
console.log('copied the generated Prisma client to dist/generated/client');
