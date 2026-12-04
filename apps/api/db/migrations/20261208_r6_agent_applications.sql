-- R6: separately registered Android agent application identities.
-- An agent app (for example com.isavecloud.agent) may enroll a device key only if its package name AND signing-certificate SHA-256
-- digests are registered here and active. Registration is an operator action; there is no self-service endpoint.
CREATE TABLE IF NOT EXISTS r6_agent_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  platform text NOT NULL CHECK (platform = 'android'),
  package_name text NOT NULL CHECK (package_name ~ '^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$' AND length(package_name) <= 150),
  cert_digests text[] NOT NULL CHECK (cardinality(cert_digests) BETWEEN 1 AND 8 AND array_to_string(cert_digests, ',') ~ '^[a-f0-9]{64}(,[a-f0-9]{64})*$'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_reason text,
  UNIQUE (platform, package_name)
);

-- Which approved application created a device key. NULL for keys made by the original app through the owner-session enrollment.
-- Only a key with an application identity can authenticate the device-only agent routes, and revoking the application stops it at once.
ALTER TABLE r6_device_keys ADD COLUMN IF NOT EXISTS application_id uuid REFERENCES r6_agent_applications(id);

-- 'agent_authorization' rows are enrollment authorizations issued to an owner for one device and one approved application.
ALTER TABLE r6_challenges ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'session';
ALTER TABLE r6_challenges ADD COLUMN IF NOT EXISTS application_id uuid REFERENCES r6_agent_applications(id);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'r6_challenges_kind_check') THEN
    ALTER TABLE r6_challenges ADD CONSTRAINT r6_challenges_kind_check
      CHECK (kind IN ('session', 'agent_authorization') AND (kind = 'session' OR application_id IS NOT NULL));
  END IF;
END $$;
