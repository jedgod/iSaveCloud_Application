import {certificateFingerprint, peekSignerFingerprint, SignatureError, verifyMdmSignature} from '../../src/mdm/apple/mdm-signature';
import {makeCa, makeDeviceCert, signBody} from '../helpers/pki';

describe('Mdm-Signature verification', () => {
  const ca = makeCa();
  const device = makeDeviceCert(ca);
  const body = Buffer.from('<plist><dict><key>MessageType</key><string>Authenticate</string></dict></plist>');

  it('accepts a body signed by a device identity issued by the CA, and reports its fingerprint', () => {
    const header = signBody(body, device);
    const signer = verifyMdmSignature(body, header, [ca.certificate]);
    expect(signer.fingerprint).toBe(certificateFingerprint(device.certificate));
    expect(peekSignerFingerprint(header)).toBe(signer.fingerprint);
  });

  it('rejects a tampered body', () => {
    const header = signBody(body, device);
    expect(() => verifyMdmSignature(Buffer.concat([body, Buffer.from(' ')]), header, [ca.certificate])).toThrow('Body digest mismatch');
  });

  it('rejects a certificate issued by a different CA', () => {
    const other = makeCa('Other CA');
    const stranger = makeDeviceCert(other);
    expect(() => verifyMdmSignature(body, signBody(body, stranger), [ca.certificate])).toThrow('not issued by the identity CA');
  });

  it('rejects an expired and a not-yet-valid certificate', () => {
    const expired = makeDeviceCert(ca, {validityDays: 1, notBeforeOffsetDays: -10});
    expect(() => verifyMdmSignature(body, signBody(body, expired), [ca.certificate])).toThrow('not valid now');
    const future = makeDeviceCert(ca, {notBeforeOffsetDays: 5});
    expect(() => verifyMdmSignature(body, signBody(body, future), [ca.certificate])).toThrow('not valid now');
  });

  it('rejects a signature made with a different key than the certificate claims', () => {
    const a = makeDeviceCert(ca);
    const b = makeDeviceCert(ca);
    // Signed with b's key but presenting a's certificate.
    const forged = signBody(body, {certificate: a.certificate, privateKey: b.privateKey});
    expect(() => verifyMdmSignature(body, forged, [ca.certificate])).toThrow('Signature verification failed');
  });

  it.each([['missing', undefined], ['garbage', 'not-base64-cms'], ['empty', '']])('rejects a %s header', (_n, header) => {
    expect(() => verifyMdmSignature(body, header as string | undefined, [ca.certificate])).toThrow(SignatureError);
  });
});
