import {createHash} from 'node:crypto';
import {mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

// The drill is a plain Node script (it must run on a recovery host without a TypeScript build), so it is loaded untyped.
// eslint-disable-next-line @typescript-eslint/no-var-requires, @typescript-eslint/no-explicit-any
const drill: any = require('../../scripts/restore-dr-drill.js');

const sha = (text: string | Buffer) => createHash('sha256').update(text).digest('hex');

describe('restore drill: the checks that need no database', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'mdm-drill-test-')); });
  afterEach(() => rmSync(dir, {recursive: true, force: true}));

  describe('migration hashing matches scripts/apply-migrations.js', () => {
    const write = (root: string, name: string, sql: string) => {
      mkdirSync(join(root, name), {recursive: true});
      writeFileSync(join(root, name, 'migration.sql'), sql);
    };

    it('hashes the BOM-stripped SQL, sorts by name, and ignores folders without migration.sql', () => {
      write(dir, '20260102_b', 'SELECT 2;');
      write(dir, '20260101_a', '﻿SELECT 1;'); // a UTF-8 BOM must not change the checksum
      mkdirSync(join(dir, 'not_a_migration'));
      writeFileSync(join(dir, 'migration_lock.toml'), 'x');
      expect(drill.readLocalMigrations(dir)).toEqual([
        {name: '20260101_a', checksum: sha('SELECT 1;')},
        {name: '20260102_b', checksum: sha('SELECT 2;')},
      ]);
    });

    it('agrees with the real repository migrations (so a restored registry written by apply-migrations compares equal)', () => {
      const real = drill.readLocalMigrations();
      expect(real.length).toBeGreaterThan(0);
      for (const migration of real) expect(migration.checksum).toMatch(/^[a-f0-9]{64}$/);
      const root = join(__dirname, '..', '..', 'prisma', 'migrations');
      const folders = readdirSync(root, {withFileTypes: true}).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
      expect(real.map(item => item.name)).toEqual(folders);
      const first = real[0];
      const sql = readFileSync(join(root, first.name, 'migration.sql'), 'utf8').replace(/^﻿/, '');
      expect(first.checksum).toBe(sha(sql));
    });

    it('fails clearly when there is no migration directory', () => {
      expect(() => drill.readLocalMigrations(join(dir, 'missing'))).toThrow(/Migration directory not found/);
    });
  });

  describe('compareMigrationChecksums', () => {
    const local = [{name: 'a', checksum: 'x'}, {name: 'b', checksum: 'y'}];
    it('accepts an identical registry', () => {
      expect(() => drill.compareMigrationChecksums(local, [{name: 'b', checksum: 'y'}, {name: 'a', checksum: 'x'}])).not.toThrow();
    });
    it('reports a missing migration, a changed checksum and an unexpected extra, all at once', () => {
      let message = '';
      try { drill.compareMigrationChecksums(local, [{name: 'a', checksum: 'CHANGED'}, {name: 'zzz', checksum: 'q'}]); } catch (error) { message = (error as Error).message; }
      expect(message).toContain('Checksum mismatch: a');
      expect(message).toContain('Missing restored migration: b');
      expect(message).toContain('Unexpected migration in backup: zzz');
    });
  });

  describe('verifyBackupChecksum', () => {
    const files = (content: string, checksumLine: string) => {
      const backup = join(dir, 'mdm.dump.age');
      const checksum = `${backup}.sha256`;
      writeFileSync(backup, content);
      writeFileSync(checksum, checksumLine);
      return {backup, checksum};
    };
    it('accepts the standard sha256sum format', () => {
      const {backup, checksum} = files('encrypted bytes', `${sha('encrypted bytes')}  mdm.dump.age\n`);
      expect(() => drill.verifyBackupChecksum(backup, checksum)).not.toThrow();
    });
    it('rejects a changed file, a malformed digest and missing files', () => {
      const tampered = files('encrypted bytes', `${sha('different bytes')}  mdm.dump.age`);
      expect(() => drill.verifyBackupChecksum(tampered.backup, tampered.checksum)).toThrow(/checksum mismatch/);
      const malformed = files('encrypted bytes', 'not-a-digest  mdm.dump.age');
      expect(() => drill.verifyBackupChecksum(malformed.backup, malformed.checksum)).toThrow(/valid SHA-256/);
      expect(() => drill.verifyBackupChecksum(join(dir, 'nope'), malformed.checksum)).toThrow(/backup not found/);
      expect(() => drill.verifyBackupChecksum(malformed.backup, join(dir, 'nope.sha256'))).toThrow(/checksum file not found/);
    });
  });

  describe('validateConfig refuses unsafe targets', () => {
    const good = {
      BACKUP_FILE: '/b/mdm.dump.age', BACKUP_CHECKSUM_FILE: '/b/mdm.dump.age.sha256', AGE_IDENTITY_FILE: '/k/id.txt',
      DRILL_ADMIN_DATABASE_URL: 'postgresql://drill:secret@dr-postgres.internal:5432/postgres?sslmode=require', DRILL_ALLOWED_HOSTS: 'dr-postgres.internal',
    } as NodeJS.ProcessEnv;
    it('accepts an allow-listed maintenance database', () => {
      expect(drill.validateConfig(good).adminUrl).toContain('dr-postgres.internal');
    });
    it('is case-insensitive about hosts but exact about them', () => {
      expect(() => drill.validateConfig({...good, DRILL_ALLOWED_HOSTS: 'DR-Postgres.Internal'})).not.toThrow();
      expect(() => drill.validateConfig({...good, DRILL_ALLOWED_HOSTS: 'dr-postgres.internal.evil.example'})).toThrow(/not in DRILL_ALLOWED_HOSTS/);
      expect(() => drill.validateConfig({...good, DRILL_ALLOWED_HOSTS: ' , '})).toThrow(/DRILL_ALLOWED_HOSTS is required|not in DRILL_ALLOWED_HOSTS/);
    });
    it('refuses a host that is not allow-listed, e.g. a production database', () => {
      expect(() => drill.validateConfig({...good, DRILL_ADMIN_DATABASE_URL: 'postgresql://u:p@prod-db.example:5432/postgres'})).toThrow(/Refusing to run/);
    });
    it('refuses an application database or a non-PostgreSQL URL', () => {
      expect(() => drill.validateConfig({...good, DRILL_ADMIN_DATABASE_URL: 'postgresql://u:p@dr-postgres.internal/isavecloud'})).toThrow(/postgres maintenance database/);
      expect(() => drill.validateConfig({...good, DRILL_ADMIN_DATABASE_URL: 'mysql://u:p@dr-postgres.internal/postgres'})).toThrow(/PostgreSQL URL/);
    });
    it('refuses to keep the temporary database, and demands every required setting', () => {
      expect(() => drill.validateConfig({...good, DRILL_KEEP_DATABASE: 'true'})).toThrow(/unsupported/);
      for (const name of ['BACKUP_FILE', 'BACKUP_CHECKSUM_FILE', 'AGE_IDENTITY_FILE', 'DRILL_ADMIN_DATABASE_URL', 'DRILL_ALLOWED_HOSTS']) {
        expect(() => drill.validateConfig({...good, [name]: ''})).toThrow(new RegExp(`${name} is required`));
      }
    });
  });

  describe('identifiers and URLs', () => {
    it('quotes identifiers so a hostile name cannot break out', () => {
      expect(drill.quoteIdentifier('isavecloud_drill_1_ab')).toBe('"isavecloud_drill_1_ab"');
      expect(drill.quoteIdentifier('a"; DROP DATABASE postgres; --')).toBe('"a""; DROP DATABASE postgres; --"');
    });
    it('builds the target URL for the temporary database and keeps the connection options', () => {
      const url = new URL(drill.createTemporaryDatabaseUrl('postgresql://u:p@h:5432/postgres?sslmode=require&schema=public', 'isavecloud_drill_9'));
      expect(url.pathname).toBe('/isavecloud_drill_9');
      expect(url.searchParams.get('sslmode')).toBe('require');
      expect(url.searchParams.has('schema')).toBe(false);
    });
    it('requires every critical table named by the drill to exist in the real schema', () => {
      const root = join(__dirname, '..', '..', 'prisma', 'migrations');
      // Tables are spread across migrations (tenant_member arrives in the second), so read them all.
      const sql = readdirSync(root, {withFileTypes: true}).filter(entry => entry.isDirectory()).map(entry => readFileSync(join(root, entry.name, 'migration.sql'), 'utf8')).join('\n');
      for (const table of drill.REQUIRED_TABLES) expect(sql).toMatch(new RegExp(`CREATE TABLE (IF NOT EXISTS )?("?mdm"?\\.)?"?${table}"?\\b`, 'i'));
    });
  });
});
