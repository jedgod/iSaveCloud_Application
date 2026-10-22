import {LegalDocument} from '@/components/legal-document';

export const metadata = {title: 'Terms of Service | iSaveCloud'};
export default function Terms() {
  const email = process.env.LEGAL_CONTACT_EMAIL || 'support@isavecloud.com';
  return (
    <LegalDocument title="Terms of Service">
      <section>
        <h2>The service and these terms</h2>
        <p>
          iSaveCloud provides supported account, device protection, backup,
          sharing, and recovery features. iSaveCloud is based in Maryland,
          United States. These draft terms require review and an effective date
          before they can govern use of a public service.
        </p>
      </section>
      <section>
        <h2>Your account</h2>
        <p>
          Provide accurate account and ownership information, protect your
          credentials, and use available MFA controls. Do not share recovery
          links or codes. Tell the service operator if you suspect unauthorized
          access. Minors require verified consent from a parent or legal
          guardian before account activation. The guardian must review these
          terms and the Privacy Policy. Minor enrollment is not available until
          the verified guardian-consent process is operational and reviewed.
        </p>
      </section>
      <section>
        <h2>Authorized use only</h2>
        <p>
          Register, locate, control, or back up only devices and information you
          own or are legally authorized to manage. Obtain required consent from
          other device users. Do not use the service for stalking, unauthorized
          surveillance, accessing another person’s account, evading security
          controls, or distributing unlawful content.
        </p>
      </section>
      <section>
        <h2>Recovery and backup limitations</h2>
        <p>
          Device commands depend on connectivity, enrollment, permissions,
          operating-system restrictions, and device capabilities. A queued
          command is not a completed command. Recovery, location accuracy,
          uninterrupted access, and successful restoration cannot be guaranteed.
          iSaveCloud is not an emergency service; contact local emergency
          services when necessary. Maintain independent backups and test
          restores.
        </p>
      </section>
      <section>
        <h2>Subscriptions and payments</h2>
        <p>
          Review the price, currency, renewal period, storage limits, and device
          limits displayed at checkout before purchasing. Store-managed
          purchases are also subject to the applicable store’s rules. Final
          cancellation, refund, renewal-notice, and service-change terms must be
          confirmed for the production billing setup and applicable consumer
          law.
        </p>
      </section>
      <section>
        <h2>Your content and privacy</h2>
        <p>
          You retain your rights in your files and other content. You must have
          permission to upload or share them. Processing necessary to operate
          the features you request is described in the{' '}
          <a href="/privacy">Privacy Policy</a>. That draft policy must also be
          finalized before launch.
        </p>
      </section>
      <section>
        <h2>Suspension, closure, and deletion</h2>
        <p>
          Access may need to be restricted to address abuse, security incidents,
          legal requirements, or unpaid subscriptions. Account closure and
          deletion are subject to the published retention process and applicable
          law. Notice, export access, and any retention exceptions must be
          confirmed in the final terms.
        </p>
      </section>
      <section>
        <h2>Legal rights and disputes</h2>
        <p>
          The final terms should address Maryland and United States law while
          preserving mandatory rights in other applicable jurisdictions.
          Liability, warranties, dispute resolution, and any exclusions require
          legal review. This draft does not impose arbitration, waive consumer
          rights, or establish an unreviewed limitation of liability.
        </p>
      </section>
      <section>
        <h2>Contact</h2>
        <p>
          {email ? (
            <>
              Questions about these terms can be sent to{' '}
              <a href={`mailto:${email}`}>{email}</a>.
            </>
          ) : (
            'The public contact address is awaiting confirmation.'
          )}
        </p>
      </section>
    </LegalDocument>
  );
}
