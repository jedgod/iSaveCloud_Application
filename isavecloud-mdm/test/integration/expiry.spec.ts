import forge from 'node-forge';
import {generateKeyPairSync} from 'crypto';
import request from 'supertest';
import {ExpiryMonitorService, levelFor} from '../../src/mdm/ops/expiry-monitor.service';
import {buildWorld, World} from '../helpers/world';

jest.setTimeout(120_000);

/** A self-signed certificate that expires `days` from now (negative = already expired), as PEM. */
function certExpiringIn(days: number): string {
  const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048, publicKeyEncoding: {type: 'spki', format: 'pem'}, privateKeyEncoding: {type: 'pkcs8', format: 'pem'}});
  const key = forge.pki.privateKeyFromPem(privateKey) as forge.pki.rsa.PrivateKey;
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(publicKey);
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - 400 * 86400_000);
  cert.validity.notAfter = new Date(Date.now() + days * 86400_000);
  cert.setSubject([{name: 'commonName', value: 'test'}]);
  cert.setIssuer([{name: 'commonName', value: 'test'}]);
  cert.sign(key, forge.md.sha256.create());
  return forge.pki.certificateToPem(cert);
}

describe('provider credential expiry monitoring', () => {
  let w: World;
  const tenants: string[] = [];
  beforeAll(async () => { w = await buildWorld(); });
  afterAll(async () => w.close());

  async function server(certEnv: string, caEnv?: string) {
    const user = await w.makeUser();
    const tenant = await w.prisma.asSystem(tx => tx.mdmTenant.create({data: {organizationId: user.id, name: user.id}}));
    tenants.push(tenant.id);
    return w.prisma.asSystem(tx => tx.appleMdmServer.create({data: {tenantId: tenant.id, name: 'test', topic: 't', apnsCertificateRef: `env://${certEnv}`, apnsKeyRef: 'env://TEST_APNS_KEY', identityCaRef: caEnv ? `env://${caEnv}` : null}}));
  }
  const monitor = () => w.app.get(ExpiryMonitorService);
  const forServer = async (id: string) => (await monitor().scan()).filter(c => c.serverId === id);

  it('levels: ok beyond 45 days, warn within 45, critical within 7, expired after', () => {
    expect([100, 46, 45, 8, 7, 0, -1].map(levelFor)).toEqual(['ok', 'ok', 'warn', 'warn', 'critical', 'critical', 'expired']);
  });

  it('reads the real expiry of the APNs certificate and identity CA, and records it', async () => {
    process.env.TEST_EXP_APNS = certExpiringIn(200);
    process.env.TEST_EXP_CA = certExpiringIn(20);
    const s = await server('TEST_EXP_APNS', 'TEST_EXP_CA');
    const [apns, ca] = await forServer(s.id);
    expect(apns).toMatchObject({kind: 'apns-certificate', level: 'ok'});
    expect(apns.daysLeft).toBeGreaterThanOrEqual(199);
    expect(ca).toMatchObject({kind: 'identity-ca', level: 'warn'});
    const row = await w.sys.query(`SELECT certificate_expires FROM mdm.apple_server WHERE id=$1`, [s.id]);
    expect(row.rows[0].certificate_expires.getTime()).toBeGreaterThan(Date.now() + 199 * 86400_000);
  });

  it('flags a critical, an expired and an unreadable credential', async () => {
    process.env.TEST_EXP_CRIT = certExpiringIn(3);
    process.env.TEST_EXP_DEAD = certExpiringIn(-2);
    const crit = (await forServer((await server('TEST_EXP_CRIT')).id))[0];
    const dead = (await forServer((await server('TEST_EXP_DEAD')).id))[0];
    const junk = (await forServer((await server('TEST_APNS_CERT')).id))[0]; // "cert-pem": not a certificate
    expect(crit.level).toBe('critical');
    expect(dead.level).toBe('expired');
    expect(dead.daysLeft).toBeLessThan(0);
    expect(junk).toMatchObject({level: 'unreadable', expiresAt: null});
  });

  it('is exposed on /health by name, date and level only, and turns credentialsOk off when something is wrong', async () => {
    const res = await request(w.app.getHttpServer()).get('/api/mdm/health');
    expect(res.status).toBe(200);
    expect(res.body.credentialsOk).toBe(false); // the expired/critical/unreadable servers above
    expect(res.body.credentialsCheckedAt).toEqual(expect.any(String));
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/BEGIN CERTIFICATE|PRIVATE KEY|env:\/\//);
    expect(res.body.credentials.every((c: {kind: string}) => ['apns-certificate', 'identity-ca', 'profile-signing-certificate'].includes(c.kind))).toBe(true);
  });

  it('disabled servers are not scanned, and a healthy-only deployment reports ok', async () => {
    await w.sys.query(`UPDATE mdm.apple_server SET enabled=false WHERE tenant_id = ANY($1::uuid[])`, [tenants]);
    const after = await monitor().scan();
    expect(after.filter(c => tenants.includes(c.serverId ?? ''))).toHaveLength(0);
    const health = await request(w.app.getHttpServer()).get('/api/mdm/health');
    expect(health.body.credentialsOk).toBe(true);
  });
});
