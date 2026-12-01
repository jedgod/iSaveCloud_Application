import {randomUUID} from 'crypto';
import forge from 'node-forge';
import {buildPlist} from './plist';
import type {IssuedIdentity} from './identity-issuer';

/** Version of the disclosure shown before a personal device can enroll. Bump it when the wording changes; consent is recorded against it. */
export const CONSENT_VERSION = '2026-11-v1';

export const ENROLLMENT_PROFILE_IDENTIFIER = 'com.isavecloud.mdm.enroll';

export function consentText(kind: 'PERSONAL' | 'COMPANY'): string {
  return kind === 'PERSONAL'
    ? 'iSaveCloud can manage work data on this personal device. It cannot see your personal apps, photos, messages, browsing or location, and it cannot erase or lock the whole device. You can remove management at any time in Settings.'
    : 'This is a company-owned device. iSaveCloud can manage the whole device, including lock, Lost Mode and erase, as authorised by your organisation. Management scope is limited to what the organisation policy allows.';
}

export type ProfileInput = {
  serverUrl: string;
  checkInUrl: string;
  topic: string;
  identity: IssuedIdentity;
  ownership: 'PERSONAL' | 'COMPANY';
  /** Apple User Enrollment (BYOD). Requires a Managed Apple ID and uses the BYOD enrollment mode. */
  userEnrollment: boolean;
  managedAppleId?: string;
  organization?: string;
};

// Access rights: device enrollment grants the standard management set; User Enrollment grants none beyond what Apple's BYOD mode allows.
const ACCESS_RIGHTS_DEVICE = 8191;

export function buildEnrollmentProfile(input: ProfileInput): string {
  if (input.userEnrollment && (input.ownership !== 'PERSONAL' || !input.managedAppleId)) throw new Error('User Enrollment needs a personally owned device and a Managed Apple ID');
  const mdm: Record<string, unknown> = {
    PayloadType: 'com.apple.mdm',
    PayloadVersion: 1,
    PayloadIdentifier: `${ENROLLMENT_PROFILE_IDENTIFIER}.mdm`,
    PayloadUUID: randomUUID().toUpperCase(),
    PayloadDisplayName: 'iSaveCloud Device Management',
    IdentityCertificateUUID: input.identity.certificateUuid,
    Topic: input.topic,
    ServerURL: input.serverUrl,
    CheckInURL: input.checkInUrl,
    CheckOutWhenRemoved: true,
    SignMessage: true,
    ServerCapabilities: [],
    ...(input.userEnrollment ? {EnrollmentMode: 'BYOD', AssignedManagedAppleID: input.managedAppleId} : {AccessRights: ACCESS_RIGHTS_DEVICE}),
  };
  const identityPayload = {
    PayloadType: 'com.apple.security.pkcs12',
    PayloadVersion: 1,
    PayloadIdentifier: `${ENROLLMENT_PROFILE_IDENTIFIER}.identity`,
    PayloadUUID: input.identity.certificateUuid,
    PayloadDisplayName: 'iSaveCloud device identity',
    PayloadContent: input.identity.pkcs12Der,
    Password: input.identity.password,
  };
  return buildPlist({
    PayloadType: 'Configuration',
    PayloadVersion: 1,
    PayloadIdentifier: ENROLLMENT_PROFILE_IDENTIFIER,
    PayloadUUID: randomUUID().toUpperCase(),
    PayloadDisplayName: 'iSaveCloud Enrollment',
    PayloadOrganization: input.organization ?? 'iSaveCloud',
    PayloadDescription: consentText(input.ownership),
    // The person can always remove the profile on a personal device; company devices follow organisation policy.
    PayloadRemovalDisallowed: false,
    PayloadContent: [identityPayload, mdm],
  });
}

/**
 * Signs the profile (CMS SignedData, content included) with a TLS-trusted certificate so iOS shows the organisation as verified instead of
 * "Not Signed". Optional: without a signing certificate the unsigned XML profile is still valid, and enrollment works.
 */
export function signProfile(xml: string, signing: {certificatePem: string; privateKeyPem: string; chainPem?: string[]}): Buffer {
  const certificate = forge.pki.certificateFromPem(signing.certificatePem);
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(Buffer.from(xml, 'utf8').toString('binary'));
  p7.addCertificate(certificate);
  for (const chain of signing.chainPem ?? []) p7.addCertificate(forge.pki.certificateFromPem(chain));
  p7.addSigner({
    key: forge.pki.privateKeyFromPem(signing.privateKeyPem), certificate, digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      {type: forge.pki.oids.contentType, value: forge.pki.oids.data},
      {type: forge.pki.oids.messageDigest},
      {type: forge.pki.oids.signingTime, value: new Date() as unknown as string},
    ],
  });
  p7.sign();
  return Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), 'binary');
}
