import forge from 'node-forge';
import {createHash} from 'crypto';

/**
 * Apple signs every MDM request body with the device identity certificate and sends the detached CMS signature in the `Mdm-Signature` header.
 * This verifies that signature (RFC 5652 SignedData, signerInfo with authenticated attributes), that the signer certificate was issued by the
 * identity CA we operate, and that it is within its validity period. Callers then pin the certificate fingerprint to the enrolled device.
 *
 * node-forge's PKCS#7 `verify` is not implemented, so the SignedData structure is walked directly with forge's ASN.1 reader.
 */
export class SignatureError extends Error {}

const OID = {
  signedData: '1.2.840.113549.1.7.2',
  messageDigest: '1.2.840.113549.1.9.4',
  sha1: '1.3.14.3.2.26',
  sha256: '2.16.840.1.101.3.4.2.1',
  sha384: '2.16.840.1.101.3.4.2.2',
  sha512: '2.16.840.1.101.3.4.2.3',
} as const;

const DIGESTS: Record<string, () => forge.md.MessageDigest> = {
  [OID.sha1]: () => forge.md.sha1.create(),
  [OID.sha256]: () => forge.md.sha256.create(),
  [OID.sha384]: () => forge.md.sha384.create(),
  [OID.sha512]: () => forge.md.sha512.create(),
};

type Asn1 = forge.asn1.Asn1;
const oidOf = (node: Asn1) => forge.asn1.derToOid(node.value as string);
const children = (node: Asn1): Asn1[] => (Array.isArray(node.value) ? (node.value as Asn1[]) : []);

export type VerifiedSigner = {certificate: forge.pki.Certificate; fingerprint: string};

export function certificateFingerprint(cert: forge.pki.Certificate): string {
  return createHash('sha256').update(Buffer.from(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes(), 'binary')).digest('hex');
}

type ParsedSignature = {
  signer: forge.pki.Certificate;
  digestAlgorithm: string;
  attrs?: Asn1;
  signature: string;
};

function parseSignature(header: string | undefined): ParsedSignature {
  if (!header) throw new SignatureError('Missing Mdm-Signature');
  let root: Asn1;
  try {
    root = forge.asn1.fromDer(forge.util.createBuffer(Buffer.from(header, 'base64').toString('binary')));
  } catch {
    throw new SignatureError('Malformed Mdm-Signature');
  }
  // ContentInfo ::= SEQUENCE { contentType OID, content [0] EXPLICIT SignedData }
  const [contentType, explicit] = children(root);
  if (!contentType || oidOf(contentType) !== OID.signedData || !explicit) throw new SignatureError('Not a CMS SignedData');
  const signedData = children(explicit)[0];
  const parts = children(signedData);
  // version, digestAlgorithms, encapContentInfo, [0] certificates?, [1] crls?, signerInfos
  const certsNode = parts.find(part => part.tagClass === forge.asn1.Class.CONTEXT_SPECIFIC && part.type === 0);
  const signerInfos = parts[parts.length - 1];
  const signerInfo = children(signerInfos)[0];
  if (!certsNode || !signerInfo || children(signerInfos).length !== 1) throw new SignatureError('Expected exactly one signer');

  let certificates: forge.pki.Certificate[];
  try {
    certificates = children(certsNode).map(node => forge.pki.certificateFromAsn1(node));
  } catch {
    throw new SignatureError('Malformed certificate');
  }
  const fields = children(signerInfo);
  // SignerInfo: version, sid(issuerAndSerialNumber), digestAlgorithm, [0] authAttrs?, signatureAlgorithm, signature, [1] unsignedAttrs?
  const digestAlgorithm = oidOf(children(fields[2])[0]);
  const hasAttrs = fields[3]?.tagClass === forge.asn1.Class.CONTEXT_SPECIFIC && fields[3].type === 0;
  const signature = (fields[hasAttrs ? 5 : 4]?.value as string) ?? '';
  const [issuerNode, serialNode] = children(fields[1]);
  if (!issuerNode || !serialNode) throw new SignatureError('Malformed signer identifier');
  const serial = forge.util.bytesToHex(serialNode.value as string).replace(/^0+(?=.)/, '');
  const issuerDer = forge.asn1.toDer(issuerNode).getBytes();
  const signer = certificates.find(cert => cert.serialNumber.replace(/^0+(?=.)/, '') === serial && forge.asn1.toDer(forge.pki.distinguishedNameToAsn1(cert.issuer)).getBytes() === issuerDer);
  if (!signer) throw new SignatureError('Signer certificate not found');
  return {signer, digestAlgorithm, attrs: hasAttrs ? fields[3] : undefined, signature};
}

/** The fingerprint of the certificate that claims to have signed the request. NOT proof of anything until verifyMdmSignature passes. */
export function peekSignerFingerprint(header: string | undefined): string {
  return certificateFingerprint(parseSignature(header).signer);
}

export function verifyMdmSignature(body: Buffer, header: string | undefined, caCertificates: forge.pki.Certificate[], now = new Date()): VerifiedSigner {
  const {signer, digestAlgorithm, attrs, signature} = parseSignature(header);
  const makeDigest = DIGESTS[digestAlgorithm];
  if (!makeDigest) throw new SignatureError('Unsupported digest algorithm');
  const bodyDigest = makeDigest();
  bodyDigest.update(body.toString('binary'));
  let signedBytes: string;
  if (attrs) {
    // The signature covers the DER encoding of the attributes re-tagged as SET OF (0x31), and the messageDigest attribute must match the body.
    const attrList = children(attrs);
    const mdAttr = attrList.find(attr => oidOf(children(attr)[0]) === OID.messageDigest);
    const expected = mdAttr ? (children(children(mdAttr)[1])[0].value as string) : undefined;
    if (!expected || expected !== bodyDigest.digest().getBytes()) throw new SignatureError('Body digest mismatch');
    const set = forge.asn1.create(forge.asn1.Class.UNIVERSAL, forge.asn1.Type.SET, true, attrList);
    const attrDigest = makeDigest();
    attrDigest.update(forge.asn1.toDer(set).getBytes());
    signedBytes = attrDigest.digest().getBytes();
  } else {
    signedBytes = bodyDigest.digest().getBytes();
  }
  try {
    if (!(signer.publicKey as forge.pki.rsa.PublicKey).verify(signedBytes, signature)) throw new Error('bad');
  } catch {
    throw new SignatureError('Signature verification failed');
  }
  if (now < signer.validity.notBefore || now > signer.validity.notAfter) throw new SignatureError('Signer certificate is not valid now');
  // Must chain to a CA we issued device identities from. A certificate signed by anyone else is not an enrolled device.
  const trusted = caCertificates.some(ca => {
    try {
      return ca.verify(signer);
    } catch {
      return false;
    }
  });
  if (!trusted) throw new SignatureError('Signer certificate is not issued by the identity CA');
  return {certificate: signer, fingerprint: certificateFingerprint(signer)};
}
