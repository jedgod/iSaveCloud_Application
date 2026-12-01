import {randomUUID} from 'crypto';
import forge from 'node-forge';
import {buildEnrollmentProfile, CONSENT_VERSION, consentText, signProfile} from '../../src/mdm/apple/enrollment-profile';
import {issueDeviceIdentity, loadIdentityCa} from '../../src/mdm/apple/identity-issuer';
import {certificateFingerprint, verifyMdmSignature} from '../../src/mdm/apple/mdm-signature';
import {parsePlist} from '../../src/mdm/apple/plist';
import {makeCa, makeDeviceCert} from '../helpers/pki';

const identity = () => issueDeviceIdentity(loadIdentityCa(makeCa().pem), 'isavecloud-test');
const input = (over: Record<string, unknown> = {}) => ({
  serverUrl: 'https://mdm.example.com/api/mdm/apple/connect', checkInUrl: 'https://mdm.example.com/api/mdm/apple/checkin', topic: 'com.apple.mgmt.External.test',
  identity: identity(), ownership: 'COMPANY' as const, userEnrollment: false, ...over,
});

describe('Apple enrollment profile', () => {
  it('company device enrollment grants device management and can be removed per organisation policy', () => {
    const profile = parsePlist(Buffer.from(buildEnrollmentProfile(input())));
    const [identityPayload, mdm] = profile['PayloadContent'] as Record<string, unknown>[];
    expect(mdm).toMatchObject({PayloadType: 'com.apple.mdm', SignMessage: true, CheckOutWhenRemoved: true, Topic: 'com.apple.mgmt.External.test', AccessRights: 8191});
    expect(mdm).not.toHaveProperty('EnrollmentMode');
    expect(identityPayload).toMatchObject({PayloadType: 'com.apple.security.pkcs12'});
    expect(mdm['IdentityCertificateUUID']).toBe(identityPayload['PayloadUUID']);
    expect(String(profile['PayloadDescription'])).toContain('company-owned');
  });

  it('BYOD uses User Enrollment: BYOD mode, a Managed Apple ID, no device-wide access rights, and the person can always leave', () => {
    const profile = parsePlist(Buffer.from(buildEnrollmentProfile(input({ownership: 'PERSONAL', userEnrollment: true, managedAppleId: 'sam@appleid.example.com'}))));
    const mdm = (profile['PayloadContent'] as Record<string, unknown>[])[1];
    expect(mdm).toMatchObject({EnrollmentMode: 'BYOD', AssignedManagedAppleID: 'sam@appleid.example.com'});
    expect(mdm).not.toHaveProperty('AccessRights');
    expect(profile['PayloadRemovalDisallowed']).toBe(false);
    expect(String(profile['PayloadDescription'])).toMatch(/cannot see your personal apps/);
    expect(String(profile['PayloadDescription'])).toMatch(/cannot erase or lock the whole device/);
  });

  it('refuses a User Enrollment profile without a Managed Apple ID or for company ownership', () => {
    expect(() => buildEnrollmentProfile(input({ownership: 'PERSONAL', userEnrollment: true}))).toThrow('Managed Apple ID');
    expect(() => buildEnrollmentProfile(input({ownership: 'COMPANY', userEnrollment: true, managedAppleId: 'a@b.c'}))).toThrow();
  });

  it('delivers a working identity: PKCS#12 decodes with its password, chains to the CA, and the fingerprint is the one to pin', () => {
    const ca = makeCa();
    const issued = issueDeviceIdentity(loadIdentityCa(ca.pem), 'device-1');
    const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(issued.pkcs12Der.toString('binary')), issued.password);
    const bags = p12.getBags({bagType: forge.pki.oids.certBag})[forge.pki.oids.certBag] ?? [];
    const leaf = bags.map(bag => bag.cert as forge.pki.Certificate).find(cert => cert.subject.getField('CN').value === 'device-1') as forge.pki.Certificate;
    expect(certificateFingerprint(leaf)).toBe(issued.fingerprint);
    expect(ca.certificate.verify(leaf)).toBe(true);
    expect(() => forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(issued.pkcs12Der.toString('binary')), 'wrong-password')).toThrow();
    expect(issued.password.length).toBeGreaterThanOrEqual(20);
  });

  it('every issued identity is unique', () => {
    const ca = loadIdentityCa(makeCa().pem);
    const a = issueDeviceIdentity(ca, 'x');
    const b = issueDeviceIdentity(ca, 'x');
    expect(a.fingerprint).not.toBe(b.fingerprint);
    expect(a.certificateUuid).not.toBe(b.certificateUuid);
  });

  it('refuses incomplete CA material', () => {
    expect(() => loadIdentityCa(Buffer.from('-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----'))).toThrow();
    expect(() => loadIdentityCa(Buffer.from(randomUUID()))).toThrow('incomplete');
  });

  it('exposes a versioned consent disclosure that states what is and is not managed', () => {
    expect(CONSENT_VERSION).toMatch(/^\d{4}-\d{2}-v\d+$/);
    expect(consentText('PERSONAL')).toMatch(/personal apps, photos, messages, browsing or location/);
    expect(consentText('COMPANY')).toMatch(/Lost Mode and erase/);
  });

  it('can be signed with an organisation certificate: the signed profile verifies, carries the exact XML, and breaks if altered', () => {
    const ca = makeCa('Org Root');
    const org = makeDeviceCert(ca);
    const xml = buildEnrollmentProfile(input());
    const pem = (cert: forge.pki.Certificate) => forge.pki.certificateToPem(cert);
    const signed = signProfile(xml, {certificatePem: pem(org.certificate), privateKeyPem: forge.pki.privateKeyToPem(org.privateKey), chainPem: [pem(ca.certificate)]});
    // Content is embedded and identical.
    // ContentInfo { OID, [0] { SignedData { version, digestAlgs, encapContentInfo { OID, [0] { OCTET STRING content } }, ... } } }
    const root = forge.asn1.fromDer(forge.util.createBuffer(signed.toString('binary')));
    const signedData = (((root.value as forge.asn1.Asn1[])[1].value as forge.asn1.Asn1[])[0].value as forge.asn1.Asn1[]);
    const encap = (signedData[2].value as forge.asn1.Asn1[])[1];
    const octets = (encap.value as forge.asn1.Asn1[])[0];
    const embedded = Array.isArray(octets.value) ? (octets.value as forge.asn1.Asn1[]).map(part => part.value as string).join('') : (octets.value as string);
    expect(Buffer.from(embedded, 'binary').toString('utf8')).toBe(xml);
    // The signature is valid over that content and chains to the organisation's CA.
    expect(verifyMdmSignature(Buffer.from(xml), signed.toString('base64'), [ca.certificate]).fingerprint).toBe(certificateFingerprint(org.certificate));
    expect(() => verifyMdmSignature(Buffer.from(xml + ' '), signed.toString('base64'), [ca.certificate])).toThrow('Body digest mismatch');
    // Still parseable as a profile once the signature wrapper is removed.
    expect(parsePlist(Buffer.from(xml))['PayloadType']).toBe('Configuration');
  });
});
