'use strict';
/**
 * Prisma passes migration.sql to PostgreSQL verbatim, so a UTF-8 byte-order mark fails the whole migration with a syntax error at "﻿...".
 * (The lost-mode migration shipped with one and could not be deployed until it was stripped.) Keep every migration BOM-free.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'prisma', 'migrations');
const files = fs.readdirSync(root, {withFileTypes: true})
  .filter(entry => entry.isDirectory())
  .map(entry => path.join(root, entry.name, 'migration.sql'))
  .filter(file => fs.existsSync(file));

describe('prisma migrations', () => {
  it('finds migrations to check', () => expect(files.length).toBeGreaterThan(10));
  it.each(files.map(f => [path.basename(path.dirname(f)), f]))('%s has no byte-order mark', (_name, file) => {
    const head = fs.readFileSync(file).subarray(0, 3);
    expect([...head]).not.toEqual([0xef, 0xbb, 0xbf]);
  });
});
