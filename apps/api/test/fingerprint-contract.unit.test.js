/**
 * v8.3 fingerprint contract adapter: parsing, redaction, hashing, comparison and safety scan. No database.
 */
const {toContract, fromContract, canonicalize, safetyScan, redactDefault} = require('../scripts/fingerprint-contract');

const legacy = () => ({
  fingerprintVersion: 1,
  generatedAt: '2026-11-19T00:00:00.000Z',
  serverVersion: '16.4',
  tables: [{name: 'users', kind: 'r'}, {name: 'devices', kind: 'r'}, {name: 'v_active', kind: 'v'}],
  columns: [
    {table_name: 'users', column_name: 'id', ordinal_position: 1, data_type: 'uuid', udt_name: 'uuid', is_nullable: 'NO', column_default: 'gen_random_uuid()'},
    {table_name: 'users', column_name: 'role', ordinal_position: 2, data_type: 'text', udt_name: 'text', is_nullable: 'NO', column_default: "'USER'::text"},
    {table_name: 'users', column_name: 'secret_note', ordinal_position: 3, data_type: 'text', udt_name: 'text', is_nullable: 'YES', column_default: "'hunter2-super-secret'::text"},
    {table_name: 'users', column_name: 'bio', ordinal_position: 4, data_type: 'text', udt_name: 'text', is_nullable: 'YES', column_default: null},
    {table_name: 'devices', column_name: 'id', ordinal_position: 1, data_type: 'uuid', udt_name: 'uuid', is_nullable: 'NO', column_default: null},
    {table_name: 'devices', column_name: 'user_id', ordinal_position: 2, data_type: 'uuid', udt_name: 'uuid', is_nullable: 'NO', column_default: null},
    {table_name: 'devices', column_name: 'status', ordinal_position: 3, data_type: 'text', udt_name: 'text', is_nullable: 'NO', column_default: "'ACTIVE'::text"},
    {table_name: 'v_active', column_name: 'id', ordinal_position: 1, data_type: 'uuid', udt_name: 'uuid', is_nullable: 'YES', column_default: null},
  ],
  constraints: [
    {table_name: 'users', name: 'users_pkey', type: 'p', definition: 'PRIMARY KEY (id)'},
    {table_name: 'users', name: 'users_id_not_null', type: 'n', definition: 'NOT NULL id'},
    {table_name: 'devices', name: 'devices_pkey', type: 'p', definition: 'PRIMARY KEY (id)'},
    {table_name: 'devices', name: 'devices_user_fk', type: 'f', definition: 'FOREIGN KEY (user_id) REFERENCES users(id) ON UPDATE CASCADE ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED NOT VALID'},
    {table_name: 'devices', name: 'devices_status_chk', type: 'c', definition: "CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'LOST'::text])))"},
    {table_name: 'devices', name: 'devices_user_status_uq', type: 'u', definition: 'UNIQUE (user_id, status)'},
  ],
  indexes: [
    {table_name: 'users', name: 'users_pkey', definition: 'CREATE UNIQUE INDEX users_pkey ON public.users USING btree (id)'},
    {table_name: 'devices', name: 'devices_pkey', definition: 'CREATE UNIQUE INDEX devices_pkey ON public.devices USING btree (id)'},
    {table_name: 'devices', name: 'devices_one_active', definition: "CREATE UNIQUE INDEX devices_one_active ON public.devices USING btree (user_id) WHERE (status = 'ACTIVE'::text)"},
    {table_name: 'devices', name: 'devices_lower_idx', definition: 'CREATE INDEX devices_lower_idx ON public.devices USING btree (lower(status), user_id DESC) INCLUDE (id)'},
  ],
  triggers: [
    {table_name: 'devices', name: 'devices_append_only', definition: 'CREATE TRIGGER devices_append_only BEFORE UPDATE OR DELETE ON public.devices FOR EACH ROW EXECUTE FUNCTION forbid_change()'},
  ],
  enums: [{name: 'role_kind', labels: '{USER,ADMIN}'}],
  extensions: [{name: 'pgcrypto', version: '1.3'}],
  migrationHistory: [{name: '20260101_init', finished: true, rolledBack: false}, {name: '20260102_bad', finished: false, rolledBack: true}],
  reviewNotes: {definitionsWithLiterals: ['constraint devices.devices_status_chk']},
  privilegeEvidence: {isSuperuser: false, canCreateDatabase: false, canCreateRole: false, canCreateInPublic: false, roleMemberships: ['pg_read_all_data'], tablePrivilegeSummary: [], verifiedAt: '2026-11-19T00:00:00.000Z', verifiedReadOnly: true},
});

describe('toContract', () => {
  const c = toContract(legacy(), {source: 'production-readonly'});
  const table = name => c.schemas[0].tables.find(t => t.name === name);

  it('declares the contract identity and never claims review or approval', () => {
    expect(c.schemaVersion).toBe('8.3.0');
    expect(c.fingerprintMetadata).toMatchObject({source: 'production-readonly', schemaOnly: true, rowsExported: false, redactionMode: 'strict'});
    expect(c.reviewNotes).toMatchObject({reviewed: false, approvedForSharing: false, containsCredentials: false, containsUserRows: false});
    expect(c.comparison.releaseVerdict).toBe('NOT-EVALUATED');
    expect(c.database.databaseLabel).toBe('REDACTED');
  });

  it('keeps safe defaults and redacts every string literal, even when the input was not redacted', () => {
    const cols = Object.fromEntries(table('users').columns.map(x => [x.name, x.default]));
    expect(cols.id).toMatchObject({status: 'safe', value: 'gen_random_uuid()'});
    expect(cols.role).toMatchObject({status: 'redacted', value: "'<redacted>'::text"});
    expect(cols.secret_note.value).toBe("'<redacted>'::text");
    expect(cols.bio.status).toBe('absent');
    expect(JSON.stringify(c)).not.toContain('hunter2');
    expect(c.reviewNotes.redactedPaths).toContain('schemas.public.users.role.default');
  });

  it('parses a foreign key completely, including actions and deferral', () => {
    const fk = table('devices').constraints.find(k => k.name === 'devices_user_fk');
    expect(fk).toMatchObject({kind: 'foreign_key', columns: ['user_id'], referencedTable: 'users', referencedColumns: ['id'], onUpdate: 'CASCADE', onDelete: 'SET NULL', deferrable: true, initiallyDeferred: true, validated: false});
  });

  it('keeps primary/unique columns, stores literal-bearing checks as a hash only, and drops NOT NULL pseudo-constraints', () => {
    const devices = table('devices');
    expect(devices.constraints.find(k => k.name === 'devices_pkey')).toMatchObject({kind: 'primary_key', columns: ['id']});
    expect(devices.constraints.find(k => k.name === 'devices_user_status_uq')).toMatchObject({kind: 'unique', columns: ['user_id', 'status']});
    const chk = devices.constraints.find(k => k.name === 'devices_status_chk');
    expect(chk.definition).toMatchObject({status: 'redacted', value: null});
    expect(chk.definition.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(chk)).not.toContain('ACTIVE');
    expect(table('users').constraints.some(k => k.name === 'users_id_not_null')).toBe(false);
  });

  it('parses indexes: columns, expression, include, partial predicate (hash only), and which one is the primary key', () => {
    const idx = Object.fromEntries(table('devices').indexes.map(i => [i.name, i]));
    expect(idx.devices_pkey).toMatchObject({primary: true, unique: true, method: 'btree', columns: ['id']});
    expect(idx.devices_one_active).toMatchObject({unique: true, primary: false, columns: ['user_id']});
    expect(idx.devices_one_active.predicate).toMatchObject({status: 'redacted', value: null});
    expect(idx.devices_lower_idx.columns).toEqual(['<expression>', 'user_id']);
    expect(idx.devices_lower_idx.includeColumns).toEqual(['id']);
    expect(idx.devices_lower_idx.expression.status).toBe('safe');
  });

  it('parses triggers, enums (including the driver array-as-string form), views, extensions and migration history', () => {
    expect(table('devices').triggers[0]).toMatchObject({name: 'devices_append_only', timing: 'BEFORE', events: ['UPDATE', 'DELETE'], functionName: 'forbid_change'});
    expect(c.schemas[0].types).toEqual([expect.objectContaining({name: 'role_kind', kind: 'enum', enumLabels: ['USER', 'ADMIN']})]);
    expect(c.schemas[0].views[0]).toMatchObject({name: 'v_active', materialized: false, definition: {status: 'unknown'}});
    expect(c.database.extensions[0]).toMatchObject({name: 'pgcrypto', version: '1.3'});
    expect(c.migrationHistory).toEqual([
      {system: 'prisma', name: '20260101_init', applied: true, rolledBack: false, order: 0},
      {system: 'prisma', name: '20260102_bad', applied: false, rolledBack: true, order: 1},
    ]);
  });

  it('carries privilege evidence from the extractor and leaves it null when the extractor did not provide it', () => {
    expect(c.database.privilegeEvidence).toMatchObject({verifiedReadOnly: true, isSuperuser: false, canCreateInPublic: false});
    const old = legacy();
    delete old.privilegeEvidence;
    const o = toContract(old, {source: 'production-readonly'});
    expect(o.database.privilegeEvidence.verifiedReadOnly).toBeNull();
    expect(o.reviewNotes.warnings.join(' ')).toMatch(/verifiedReadOnly is null/);
  });
});

describe('comparison across formats', () => {
  it('a legacy fingerprint and its contract form canonicalize to the same shape (no differences)', () => {
    const {diff} = require('../scripts/schema-diff');
    const a = canonicalize(legacy());
    const b = canonicalize(toContract(legacy(), {source: 'production-readonly'}));
    expect(diff(a, b)).toEqual([]);
  });

  it('detects a real change: a column type, a missing table and a changed literal-bearing check (by hash)', () => {
    const {diff} = require('../scripts/schema-diff');
    const changed = legacy();
    changed.columns.find(c => c.table_name === 'devices' && c.column_name === 'user_id').data_type = 'text';
    changed.tables = changed.tables.filter(t => t.name !== 'v_active');
    changed.constraints.find(k => k.name === 'devices_status_chk').definition = "CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'STOLEN'::text])))";
    const d = diff(canonicalize(legacy()), canonicalize(changed));
    expect(d.some(x => x.object === 'column' && x.key === 'devices.user_id' && x.kind === 'changed')).toBe(true);
    expect(d.some(x => x.object === 'table' && x.key === 'v_active' && x.kind === 'missing_in_actual')).toBe(true);
    expect(d.some(x => x.object === 'constraint' && x.key === 'devices:devices_status_chk' && x.kind === 'changed')).toBe(true);
  });

  it('fromContract output holds no raw literal', () => {
    expect(JSON.stringify(fromContract(toContract(legacy(), {source: 'clean-install'})))).not.toContain('hunter2');
  });
});

describe('safetyScan', () => {
  it('flags credentials, connection strings, keys, tokens and emails; passes plain schema', () => {
    expect(safetyScan('postgres://app:pw123@db.example.com:5432/x')).toEqual(expect.arrayContaining(['connection string with credentials']));
    expect(safetyScan('PGPASSWORD=abc')).toContain('password assignment');
    expect(safetyScan('-----BEGIN PRIVATE KEY-----')).toContain('private key block');
    expect(safetyScan('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig')).toContain('JWT-like token');
    expect(safetyScan('person@example.com')).toContain('email address');
    expect(safetyScan(JSON.stringify(toContract(legacy(), {source: 'clean-install'})))).toEqual([]);
  });

  it('does not mistake a column called passwordHash for a credential', () => {
    expect(safetyScan('{"name":"passwordHash","dataType":"text"}')).toEqual([]);
  });
});

describe('redactDefault', () => {
  it('keeps shape and removes literals', () => {
    expect(redactDefault("'a''b'::text")).toBe("'<redacted>'::text");
    expect(redactDefault('now()')).toBe('now()');
    expect(redactDefault("nextval('seq'::regclass)")).toBe("nextval('seq'::regclass)");
  });
});

describe('schema-fingerprint.js URL handling (no database is ever contacted in these cases)', () => {
  const {spawnSync} = require('child_process');
  const path = require('path');
  const script = path.join(__dirname, '..', 'scripts', 'schema-fingerprint.js');
  const run = (args, env = {}) => spawnSync(process.execPath, [script, ...args, '--out', path.join(require('os').tmpdir(), 'never-written.json')], {encoding: 'utf8', env: {PATH: process.env.PATH, ...env}});

  it('refuses a missing --database-url value (empty env var expanded to nothing)', () => {
    const r = run(['--database-url', '--format', 'contract']);
    expect(r.status).not.toBe(0);
    expect(r.stderr + r.stdout).toMatch(/needs a postgres/);
  });

  it('refuses --database-url-env when the variable is not set, and names the problem without any value', () => {
    const r = run(['--database-url-env', 'ISC_TEST_UNSET_VAR']);
    expect(r.status).not.toBe(0);
    expect(r.stderr + r.stdout).toMatch(/environment variable that is set/);
  });

  it('refuses a set but non-postgres value and never echoes it', () => {
    const r = run(['--database-url-env', 'ISC_TEST_BAD'], {ISC_TEST_BAD: 'mysql://user:topsecret@host/db'});
    expect(r.status).not.toBe(0);
    expect(r.stderr + r.stdout).not.toContain('topsecret');
  });

  it('refuses both flags together', () => {
    const r = run(['--database-url', 'postgres://a:b@h/d', '--database-url-env', 'X'], {X: 'postgres://a:b@h/d'});
    expect(r.status).not.toBe(0);
    expect(r.stderr + r.stdout).toMatch(/either/);
  });
});

describe('validate(): approval is a notice, not a failure, until --require-approved', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const {validate} = require('../scripts/fingerprint-contract');
  it('an unapproved file passes by default and fails with requireApproved', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fpv-')), 'c.json');
    fs.writeFileSync(file, JSON.stringify(toContract(legacy(), {source: 'clean-install'})));
    expect(validate(file)).toEqual([]);
    expect(validate(file, undefined, {requireApproved: true}).join(' ')).toMatch(/approvedForSharing is false/);
  });
});
