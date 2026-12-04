-- ARPE WP-A: managed enrollment foundation. Additive. Rehearse on a disposable PostgreSQL database first; do not run on production without a reviewed schema fingerprint and explicit approval.
-- Depends on 20261203_z_patps_engines_integration.sql (patps_engines_reject_mutation) and 20261204_patps_arpe*.sql.

-- A binding ties ONE iSaveCloud device record to ONE provider-side device, through a server-created record. Its id is what the provider echoes back (Android Management API
-- enrollmentTokenData), so the association is made by the server, not claimed by the device.
CREATE TABLE IF NOT EXISTS arpe_provider_bindings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  device_id text NOT NULL,
  platform text NOT NULL CHECK (platform IN ('ANDROID', 'IOS', 'IPADOS')),
  source text NOT NULL CHECK (source IN ('AMAPI', 'APPLE_MDM')),
  enterprise_ref text,
  challenge_id text NOT NULL,
  state text NOT NULL DEFAULT 'AWAITING_DEVICE' CHECK (state IN ('AWAITING_DEVICE', 'BOUND', 'REVOKED', 'EXPIRED')),
  provider_resource text,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  bound_at timestamptz
);
-- one open binding per device, and one provider device can belong to one iSaveCloud device only
CREATE UNIQUE INDEX IF NOT EXISTS arpe_one_open_binding_per_device ON arpe_provider_bindings (tenant_id, device_id) WHERE state IN ('AWAITING_DEVICE', 'BOUND');
CREATE UNIQUE INDEX IF NOT EXISTS arpe_one_binding_per_provider_resource ON arpe_provider_bindings (source, provider_resource) WHERE provider_resource IS NOT NULL AND state IN ('AWAITING_DEVICE', 'BOUND');

-- Every provider check is kept, accepted or not. evidence_source says where the evidence came from: PROVIDER_API only when the server called the real provider; FIXTURE rows come from
-- tests with a stand-in transport and are never accepted outside the test environment.
CREATE TABLE IF NOT EXISTS arpe_management_attestations (
  id bigserial PRIMARY KEY,
  tenant_id text NOT NULL,
  device_id text NOT NULL,
  binding_id uuid REFERENCES arpe_provider_bindings(id),
  platform text NOT NULL CHECK (platform IN ('ANDROID', 'IOS', 'IPADOS')),
  source text NOT NULL CHECK (source IN ('AMAPI', 'APPLE_MDM')),
  evidence_source text NOT NULL CHECK (evidence_source IN ('PROVIDER_API', 'FIXTURE')),
  provider_resource text NOT NULL,
  management_mode text,
  device_state text,
  policy_compliant boolean,
  verdict text NOT NULL CHECK (verdict IN ('VERIFIED', 'REJECTED')),
  reason text NOT NULL,
  evidence_digest text NOT NULL CHECK (evidence_digest ~ '^[a-f0-9]{64}$'),
  observed_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS arpe_attestations_device_idx ON arpe_management_attestations (tenant_id, device_id, observed_at DESC);
DROP TRIGGER IF EXISTS arpe_management_attestations_no_change ON arpe_management_attestations;
CREATE TRIGGER arpe_management_attestations_no_change BEFORE UPDATE OR DELETE ON arpe_management_attestations FOR EACH ROW EXECUTE FUNCTION patps_engines_reject_mutation();

-- What the signed device pulls. A pull leases a command; a command is never handed to another device.
CREATE TABLE IF NOT EXISTS arpe_platform_commands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id text NOT NULL,
  device_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('ENROLL', 'APPLY_POLICY', 'REMOVE_POLICY')),
  challenge_id text,
  policy_version text,
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[a-f0-9]{64}$'),
  state text NOT NULL DEFAULT 'QUEUED' CHECK (state IN ('QUEUED', 'LEASED', 'COMPLETED', 'CANCELLED', 'EXPIRED')),
  lease_until timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS arpe_one_open_command_per_kind ON arpe_platform_commands (tenant_id, device_id, kind) WHERE state IN ('QUEUED', 'LEASED');
CREATE INDEX IF NOT EXISTS arpe_commands_pull_idx ON arpe_platform_commands (device_id, state, expires_at);
