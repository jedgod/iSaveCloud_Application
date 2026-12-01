import forge from 'node-forge';
import {generateKeyPairSync, randomBytes} from 'crypto';

/** Test PKI: a CA, device identities, and a CMS signer that produces exactly what Apple devices send in the Mdm-Signature header. */
export function makeCa(commonName = 'Test MDM CA') {
  const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048, publicKeyEncoding: {type: 'spki', format: 'pem'}, privateKeyEncoding: {type: 'pkcs8', format: 'pem'}});
  const key = forge.pki.privateKeyFromPem(privateKey) as forge.pki.rsa.PrivateKey;
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(publicKey);
  cert.serialNumber = '01';
  cert.validity.notBefore = new Date(Date.now() - 86400_000);
  cert.validity.notAfter = new Date(Date.now() + 10 * 365 * 86400_000);
  const subject = [{name: 'commonName', value: commonName}];
  cert.setSubject(subject);
  cert.setIssuer(subject);
  cert.setExtensions([{name: 'basicConstraints', cA: true}]);
  cert.sign(key, forge.md.sha256.create());
  const pem = `${forge.pki.certificateToPem(cert)}${privateKey}`;
  return {certificate: cert, privateKey: key, pem: Buffer.from(pem)};
}

export function makeDeviceCert(ca: ReturnType<typeof makeCa>, opts: {validityDays?: number; notBeforeOffsetDays?: number} = {}) {
  const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048, publicKeyEncoding: {type: 'spki', format: 'pem'}, privateKeyEncoding: {type: 'pkcs8', format: 'pem'}});
  const key = forge.pki.privateKeyFromPem(privateKey) as forge.pki.rsa.PrivateKey;
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.publicKeyFromPem(publicKey);
  cert.serialNumber = randomBytes(8).toString('hex').replace(/^([89a-f])/, '0$1');
  cert.validity.notBefore = new Date(Date.now() + (opts.notBeforeOffsetDays ?? -1) * 86400_000);
  cert.validity.notAfter = new Date(cert.validity.notBefore.getTime() + (opts.validityDays ?? 365) * 86400_000);
  cert.setSubject([{name: 'commonName', value: 'device'}]);
  cert.setIssuer(ca.certificate.subject.attributes);
  cert.sign(ca.privateKey, forge.md.sha256.create());
  return {certificate: cert, privateKey: key};
}

/** Detached CMS signature over `body`, base64, as in the Mdm-Signature header. */
export function signBody(body: Buffer, signer: {certificate: forge.pki.Certificate; privateKey: forge.pki.rsa.PrivateKey}): string {
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(body.toString('binary'));
  p7.addCertificate(signer.certificate);
  p7.addSigner({
    key: signer.privateKey, certificate: signer.certificate, digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      {type: forge.pki.oids.contentType, value: forge.pki.oids.data},
      {type: forge.pki.oids.messageDigest},
      {type: forge.pki.oids.signingTime, value: new Date() as unknown as string},
    ],
  });
  p7.sign({detached: true});
  return Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), 'binary').toString('base64');
}
