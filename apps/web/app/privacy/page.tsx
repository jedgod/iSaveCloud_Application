import {LegalDocument} from '@/components/legal-document';

export const metadata = {title: 'Privacy Policy | iSaveCloud'};
export default function Privacy() {
  const email = process.env.LEGAL_CONTACT_EMAIL || 'support@isavecloud.com';
  return (
    <LegalDocument title="Privacy Policy">
      <section>
        <h2>Who operates the service</h2>
        <p>
          iSaveCloud operates a device protection, backup, and recovery service
          from Maryland, United States. This draft explains the data involved in
          those functions. The final operator identity and public contact
          address must be confirmed before this policy takes effect.
        </p>
      </section>
      <section>
        <h2>Information involved</h2>
        <p>
          Account information includes your email, profile details, password
          hash, authentication settings, and session records. Registered devices
          may provide identifiers, ownership documents, capability reports, and
          operational events. Files, backups, recovery evidence, and sharing
          information are processed when you use those features. Support
          requests and subscription status may also be stored.
        </p>
      </section>
      <section>
        <h2>Location and sensitive permissions</h2>
        <p>
          Device location, background location, camera, notifications, and
          biometric features depend on the platform, your permissions, and the
          features you enable. Review permission prompts before granting access.
          You can change permissions in your device settings; doing so may limit
          recovery functions. Use these features only for devices you own or are
          authorized to manage, and obtain any required consent from other
          users.
        </p>
      </section>
      <section>
        <h2>How information is used</h2>
        <p>
          Information supports account access, backups and restores, device
          registration and authorized recovery actions, subscriptions, support,
          abuse prevention, and security investigations. Password recovery sends
          a time-limited link to the account email. Resetting a password revokes
          existing account sessions and leaves MFA settings in place.
        </p>
      </section>
      <section>
        <h2>Service providers and sharing</h2>
        <p>
          The service depends on configured hosting, database, object storage,
          transactional email, payment, and mobile notification providers.
          Information is shared as needed to deliver the feature you request,
          with recipients you authorize, or when legally required. Provider
          identities, international processing locations, and any additional
          disclosures must be verified for the production deployment before
          publication.
        </p>
      </section>
      <section>
        <h2>Storage, retention, and security</h2>
        <p>
          Security controls reduce risk but cannot guarantee that every incident
          will be prevented. Retention depends on the record, account status,
          security needs, and legal obligations. Exact retention and
          backup-deletion schedules remain under review; this draft does not
          promise immediate deletion from every system. Keep independent copies
          of important files.
        </p>
      </section>
      <section>
        <h2>Your choices and requests</h2>
        <p>
          Use account settings to review available export, consent,
          location-history, and deletion controls. Some controls may require
          recent authentication. Legal rights may include access, correction,
          deletion, and other choices depending on where you live. Identity
          verification may be needed to protect account data.
        </p>
      </section>
      <section>
        <h2>Children and eligibility</h2>
        <p>
          Minors may use iSaveCloud only with verified consent from a parent or
          legal guardian. The guardian must review the account, device
          permissions, location features, and data practices before enrollment.
          Self-service enrollment for minors must remain closed until a verified
          guardian-consent and withdrawal process is operational. Requirements
          for children under 13 and other applicable age protections require
          legal review before minor enrollment opens.
        </p>
      </section>
      <section>
        <h2>Contact and changes</h2>
        <p>
          {email ? (
            <>
              Send privacy requests to <a href={`mailto:${email}`}>{email}</a>.
            </>
          ) : (
            'The public privacy contact address is awaiting confirmation.'
          )}{' '}
          Material changes will be reflected in the published policy and
          communicated as required. This draft is not a claim of certification
          or regulatory approval.
        </p>
      </section>
    </LegalDocument>
  );
}
