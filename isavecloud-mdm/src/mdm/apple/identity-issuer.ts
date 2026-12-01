import forge from 'node-forge';
import {generateKeyPairSync, randomBytes, randomUUID} from 'crypto';
import {certificateFingerprint} from './mdm-signature';

/**
 * Issues the per-device identity certificate that Apple uses to sign MDM requests. The CA key is loaded from the secret provider
 * (AppleMdmServer.identityCaRef: PEM certificate followed by PEM private key) and never stored in the database.
 * The device identity is delivered inside the enrollment profile as a PKCS#12 payload over TLS, then pinned by SHA-256 fingerprint.
 */
export type IdentityCa = {certificate: forge.pki.Certificate; privateKey: forge.pki.rsa.PrivateKey};

export function loadIdentityCa(pem: Buffer): IdentityCa {
  const text = pem.toString('utf8');
  const certPem = /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/.exec(text)?.[0];
  const keyPem = /-----BEGIN (?:RSA )?PRIVATE KEY-----[\s\S]+?-----END (?:RSA )?PRIVATE KEY-----/.exec(text)?.[0];
  if (!certPem || !keyPem) throw new Error('Identity CA material is incomplete');
  return {certificate: forge.pki.certificateFromPem(certPem), privateKey: forge.pki.privateKeyFromPem(keyPem) as forge.pki.rsa.PrivateKey};
}

export type IssuedIdentity = {pkcs12Der: Buffer; password: string; fingerprint: string; certificateUuid: string};

export function issueDeviceIdentity(ca: IdentityCa, commonName: string, validDays = 365 * 2): IssuedIdentity {
  const {privateKey: nodeKey, publicKey: nodePub} = generateKeyPairSync('rsa', {modulusLength: 2048, publicKeyEncoding: {type: 'spki', format: 'pem'}, privateKeyEncoding: {type: 'pkcs8', format: 'pem'}});
  const key = forge.pki.privateKeyFromPem(nodeKey) as forge.pki.rsa.PrivateKey;
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(nodePub);
  cert.serialNumber = randomBytes(16).toString('hex').replace(/^([89a-f])/, '0$1'); // positive INTEGER
  cert.validity.notBefore = new Date(Date.now() - 5 * 60_000);
  cert.validity.notAfter = new Date(Date.now() + validDays * 86400_000);
  cert.setSubject([{name: 'commonName', value: commonName}, {name: 'organizationName', value: 'iSaveCloud MDM'}]);
  cert.setIssuer(ca.certificate.subject.attributes);
  cert.setExtensions([
    {name: 'basicConstraints', cA: false},
    {name: 'keyUsage', digitalSignature: true, keyEncipherment: true},
    {name: 'extKeyUsage', clientAuth: true},
  ]);
  cert.sign(ca.privateKey, forge.md.sha256.create());
  const password = randomBytes(18).toString('base64url');
  const p12 = forge.pkcs12.toPkcs12Asn1(key, [cert, ca.certificate], password, {algorithm: '3des', generateLocalKeyId: true, friendlyName: 'iSaveCloud MDM identity'});
  return {pkcs12Der: Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary'), password, fingerprint: certificateFingerprint(cert), certificateUuid: randomUUID().toUpperCase()};
}
