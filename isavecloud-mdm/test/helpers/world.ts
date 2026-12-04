import 'reflect-metadata';
import {createHmac, randomBytes} from 'crypto';
import {Test} from '@nestjs/testing';
import type {NestExpressApplication} from '@nestjs/platform-express';
import {Client} from 'pg';
import {AppModule} from '../../src/app.module';
import {configureApp} from '../../src/main';
import {PrismaService} from '../../src/common/prisma.service';
import {APNS_TRANSPORT, ApnsRequest, ApnsResult} from '../../src/mdm/apple/apns.client';
import {AMAPI_FACTORY, AmapiDevice, AmapiOperation, AndroidManagementPort} from '../../src/mdm/android/amapi.port';
import {PLATFORM_BRIDGE} from '../../src/platform/platform-bridge.client';
import {PUBSUB_VERIFIER} from '../../src/mdm/android/pubsub-auth';
import {makeCa} from './pki';

export const JWT_SECRET = 'test-secret-'.padEnd(48, 'x');

export function testEnv() {
  const ca = makeCa('Test Identity CA');
  Object.assign(process.env, {
    NODE_ENV: 'test', JWT_SECRET, MDM_WORKERS: 'off', MDM_RATE_LIMIT_PER_MINUTE: '100000',
    DATABASE_URL: (process.env.DATABASE_URL ?? '').replace(/[?&]schema=\w+/, ''),
    PUBLIC_MDM_BASE_URL: 'https://mdm.test', APP_BASE_URL: 'https://app.test',
    TEST_DATA_KEY: Buffer.alloc(32, 5).toString('base64'), MDM_DATA_KEY_REF: 'env://TEST_DATA_KEY',
    APPLE_APNS_TOPIC: 'com.apple.mgmt.External.test-topic', TEST_APNS_CERT: 'cert-pem', TEST_APNS_KEY: 'key-pem', TEST_IDENTITY_CA: ca.pem.toString('utf8'),
    APPLE_APNS_CERT_SECRET_REF: 'env://TEST_APNS_CERT', APPLE_APNS_KEY_SECRET_REF: 'env://TEST_APNS_KEY', APPLE_IDENTITY_CA_SECRET_REF: 'env://TEST_IDENTITY_CA',
    ANDROID_SERVICE_ACCOUNT_SECRET_REF: 'env://TEST_APNS_CERT', ANDROID_GCP_PROJECT_ID: 'test-project', ANDROID_PUBSUB_TOPIC: 'projects/test-project/topics/t',
  });
  return {ca};
}

export class FakeApns {
  pushes: ApnsRequest[] = [];
  result: ApnsResult = {status: 200};
  async push(request: ApnsRequest) {
    this.pushes.push(request);
    return this.result;
  }
}

export class FakeAmapi implements AndroidManagementPort {
  devices = new Map<string, AmapiDevice>();
  issued: {device: string; type: string; params?: Record<string, unknown>}[] = [];
  deleted: {device: string; flags?: string[]}[] = [];
  policies: Record<string, Record<string, unknown>> = {};
  tokens: {additionalData: string; allowPersonalUsage: string; policyName: string}[] = [];
  operations = new Map<string, AmapiOperation>();
  private n = 0;
  async createSignupUrl() { return {name: 'signupUrls/1', url: 'https://play.google.com/signup'}; }
  private enterprises = 0;
  async createEnterprise() { return {name: `enterprises/LC${++this.enterprises}${Math.random().toString(36).slice(2, 7)}`}; }
  async upsertPolicy(enterprise: string, policyId: string, policy: Record<string, unknown>) {
    this.policies[policyId] = policy;
    return {name: `${enterprise}/policies/${policyId}`, version: '1'};
  }
  async createEnrollmentToken(_e: string, input: {policyName: string; allowPersonalUsage: string; additionalData: string}) {
    this.tokens.push(input);
    return {name: 'tok', value: `token-${randomBytes(4).toString('hex')}`, qrCode: '{"android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME":"x"}'};
  }
  async getDevice(name: string) { return this.devices.get(name) as AmapiDevice; }
  async issueCommand(device: string, command: {type: string; params?: Record<string, unknown>}) {
    this.issued.push({device, type: command.type, params: command.params});
    const op = {name: `${device}/operations/${++this.n}`, done: false};
    this.operations.set(op.name, op);
    return op;
  }
  async getOperation(name: string) { return this.operations.get(name) as AmapiOperation; }
  async deleteDevice(device: string, flags?: string[]) { this.deleted.push({device, flags}); }
}

export type World = Awaited<ReturnType<typeof buildWorld>>;

export async function buildWorld() {
  const {ca} = testEnv();
  const apns = new FakeApns();
  const amapi = new FakeAmapi();
  const bridged: {topic: string; payload: Record<string, unknown>}[] = [];
  const moduleRef = await Test.createTestingModule({imports: [AppModule]})
    .overrideProvider(APNS_TRANSPORT).useValue(apns)
    .overrideProvider(AMAPI_FACTORY).useValue(async () => amapi)
    .overrideProvider(PLATFORM_BRIDGE).useValue({send: async (topic: string, payload: Record<string, unknown>) => void bridged.push({topic, payload})})
    .overrideProvider(PUBSUB_VERIFIER).useValue({verify: async (header?: string) => { if (header !== 'Bearer google-ok') throw new (await import('@nestjs/common')).UnauthorizedException('bad push token'); }})
    .compile();
  const app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({bodyParser: false}));
  await app.init();
  const prisma = app.get(PrismaService);
  // `pg` has NO tenant context (row-level security hides every tenant row from it): the isolation tests use it as an outsider.
  const pg = new Client({connectionString: process.env.DATABASE_URL});
  await pg.connect();
  // `sys` is a trusted inspector for the end-to-end suites: its whole session runs in the system context.
  const sys = new Client({connectionString: process.env.DATABASE_URL});
  await sys.connect();
  await sys.query(`SELECT set_config('app.system','on',false)`);
  const created: string[] = [];

  const token = (userId: string, sid: string) => {
    const body = Buffer.from(JSON.stringify({sub: userId, sid, email: `${userId}@test.invalid`, exp: Math.floor(Date.now() / 1000) + 900})).toString('base64url');
    return `${body}.${createHmac('sha256', JWT_SECRET).update(body).digest('base64url')}`;
  };

  async function makeUser(opts: {plan?: string; status?: string; maxDevices?: number | null; stepUp?: boolean; trialEnd?: Date | null} = {}) {
    const id = `mdmtest_${randomBytes(5).toString('hex')}`;
    const sid = `sess_${randomBytes(5).toString('hex')}`;
    await pg.query(`INSERT INTO users (id, email, plan_id, subscription_status, max_devices, trial_expires_at, role) VALUES ($1, $2, $3, $4, $5, $6, 'user')`, [id, `${id}@test.invalid`, opts.plan ?? 'pro', opts.status ?? 'active', opts.maxDevices === undefined ? 25 : opts.maxDevices, opts.trialEnd ?? null]);
    const fresh = opts.stepUp === false ? null : new Date();
    await pg.query(`INSERT INTO auth_sessions (id, "userId", refresh_token_hash, refresh_token_family_id, expires_at, password_verified_at, last_step_up_at) VALUES ($1, $2, $3, $4, now() + interval '1 hour', $5, $5)`, [sid, id, randomBytes(8).toString('hex'), randomBytes(8).toString('hex'), fresh]);
    created.push(id);
    return {id, sid, auth: `Bearer ${token(id, sid)}`, setStepUp: async (on: boolean) => void (await pg.query(`UPDATE auth_sessions SET password_verified_at=$2, last_step_up_at=$2 WHERE id=$1`, [sid, on ? new Date() : null]))};
  }

  async function cleanup() {
    for (const id of created) {
      await pg.query('BEGIN');
      await pg.query(`SELECT set_config('mdm.retention_purge','on',true), set_config('app.system','on',true)`);
      await pg.query(`DELETE FROM mdm.outbox WHERE tenant_id IN (SELECT id FROM mdm.tenant WHERE organization_id=$1)`, [id]);
      await pg.query(`DELETE FROM users WHERE id=$1`, [id]);
      await pg.query('COMMIT');
    }
    created.length = 0;
  }

  return {app, ca, prisma, pg, sys, apns, amapi, bridged, makeUser, cleanup, async close() { await cleanup(); await app.close(); await pg.end(); await sys.end(); }};
}
