-- iSaveCloud MDM: initial schema. Applied by scripts/apply-migrations.js (checksummed, transactional, recorded in mdm._migrations).
-- Everything lives in the `mdm` schema; the platform's public.users and public.devices stay canonical for identity and device registration.

CREATE SCHEMA IF NOT EXISTS mdm;

-- Application role. The service's login role must be a member of it; it is NOT a superuser, so row-level security applies to it.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mdm_app') THEN CREATE ROLE mdm_app NOLOGIN; END IF;
EXCEPTION WHEN insufficient_privilege THEN
  RAISE NOTICE 'mdm_app role not created (insufficient privilege): a DBA must create it and grant it to the service login role';
END $$;

CREATE TYPE mdm."Platform" AS ENUM ('IOS', 'IPADOS', 'ANDROID');
CREATE TYPE mdm."OwnershipType" AS ENUM ('PERSONAL', 'COMPANY');
CREATE TYPE mdm."EnrollmentType" AS ENUM ('APPLE_ADE', 'APPLE_DEVICE_ENROLLMENT', 'APPLE_USER_ENROLLMENT', 'ANDROID_WORK_PROFILE', 'ANDROID_FULLY_MANAGED', 'ANDROID_DEDICATED');
CREATE TYPE mdm."EnrollmentState" AS ENUM ('NOT_ENROLLED', 'PROVISIONING_PENDING', 'OWNER_VERIFIED', 'POLICY_PENDING', 'POLICY_VERIFIED', 'DEGRADED', 'REVOKED');
CREATE TYPE mdm."ManagedDeviceStatus" AS ENUM ('PENDING', 'ENROLLING', 'ACTIVE', 'NONCOMPLIANT', 'LOST', 'RETIRING', 'RETIRED', 'BLOCKED');
CREATE TYPE mdm."CommandStatus" AS ENUM ('QUEUED', 'AWAITING_APPROVAL', 'DISPATCHING', 'SENT', 'ACKNOWLEDGED', 'ERROR', 'EXPIRED', 'CANCELLED');
CREATE TYPE mdm."CommandRisk" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');
CREATE TYPE mdm."AuditOutcome" AS ENUM ('ACCEPTED', 'DENIED', 'SUCCEEDED', 'FAILED');
CREATE TYPE mdm."OutboxStatus" AS ENUM ('PENDING', 'DELIVERED', 'DEAD');

CREATE TABLE mdm.tenant (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id text NOT NULL UNIQUE REFERENCES public.users(id) ON DELETE CASCADE,
  name            text NOT NULL,
  created_at      timestamptz(3) NOT NULL DEFAULT now(),
  updated_at      timestamptz(3) NOT NULL DEFAULT now()
);

CREATE TABLE mdm.apple_server (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            uuid NOT NULL REFERENCES mdm.tenant(id) ON DELETE CASCADE,
  name                 text NOT NULL,
  topic                text,
  apns_certificate_ref text NOT NULL,
  apns_key_ref         text NOT NULL,
  ade_token_ref        text,
  identity_ca_ref      text,
  certificate_expires  timestamptz(3),
  token_expires        timestamptz(3),
  enabled              boolean NOT NULL DEFAULT true,
  created_at           timestamptz(3) NOT NULL DEFAULT now(),
  updated_at           timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX apple_server_tenant_idx ON mdm.apple_server (tenant_id);

CREATE TABLE mdm.android_enterprise (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           uuid NOT NULL UNIQUE REFERENCES mdm.tenant(id) ON DELETE CASCADE,
  -- A Google enterprise belongs to exactly one tenant: provider notifications are routed to a tenant by this name.
  enterprise_name     text NOT NULL UNIQUE,
  service_account_ref text NOT NULL,
  pubsub_topic        text,
  enabled             boolean NOT NULL DEFAULT true,
  created_at          timestamptz(3) NOT NULL DEFAULT now(),
  updated_at          timestamptz(3) NOT NULL DEFAULT now()
);

CREATE TABLE mdm.device (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id             uuid NOT NULL REFERENCES mdm.tenant(id) ON DELETE CASCADE,
  user_id               text NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  legacy_device_id      text REFERENCES public.devices(id) ON DELETE SET NULL,
  platform              mdm."Platform" NOT NULL,
  ownership             mdm."OwnershipType" NOT NULL,
  enrollment_type       mdm."EnrollmentType" NOT NULL,
  enrollment_state      mdm."EnrollmentState" NOT NULL DEFAULT 'NOT_ENROLLED',
  status                mdm."ManagedDeviceStatus" NOT NULL DEFAULT 'PENDING',
  external_id           text NOT NULL,
  serial_number         text,
  model                 text,
  os_version            text,
  manufacturer          text,
  is_supervised         boolean NOT NULL DEFAULT false,
  is_encrypted          boolean,
  capabilities          jsonb,
  capabilities_at       timestamptz(3),
  identity_fingerprint  text,
  push_token_enc        text,
  push_magic_enc        text,
  unlock_token_enc      text,
  topic                 text,
  last_checkin_at       timestamptz(3),
  last_inventory_at     timestamptz(3),
  lost_mode_at          timestamptz(3),
  retired_at            timestamptz(3),
  apple_server_id       uuid REFERENCES mdm.apple_server(id),
  android_resource_name text,
  provider_state        jsonb,
  created_at            timestamptz(3) NOT NULL DEFAULT now(),
  updated_at            timestamptz(3) NOT NULL DEFAULT now(),
  -- A personally owned device can never be marked supervised: supervision is a company-owned state.
  CONSTRAINT device_byod_not_supervised CHECK (ownership = 'COMPANY' OR is_supervised = false),
  UNIQUE (platform, external_id)
);
CREATE INDEX device_tenant_user_idx ON mdm.device (tenant_id, user_id);
CREATE INDEX device_tenant_status_idx ON mdm.device (tenant_id, status);
CREATE INDEX device_legacy_idx ON mdm.device (legacy_device_id);

CREATE TABLE mdm.command (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          uuid NOT NULL REFERENCES mdm.tenant(id) ON DELETE CASCADE,
  device_id          uuid NOT NULL REFERENCES mdm.device(id) ON DELETE CASCADE,
  command_uuid       uuid NOT NULL UNIQUE,
  command_type       text NOT NULL,
  status             mdm."CommandStatus" NOT NULL DEFAULT 'QUEUED',
  risk               mdm."CommandRisk" NOT NULL DEFAULT 'LOW',
  payload            jsonb NOT NULL,
  response           jsonb,
  requested_by       text NOT NULL,
  approval_required  boolean NOT NULL DEFAULT false,
  idempotency_key    text,
  nonce              text NOT NULL,
  attempts           integer NOT NULL DEFAULT 0,
  -- next_attempt_at defers a command the device answered NotNow; last_wake_at paces APNs wake-ups. They are deliberately separate:
  -- a wake-up must never hide the command from the device that is about to connect.
  next_attempt_at    timestamptz(3),
  last_wake_at       timestamptz(3),
  error_code         text,
  error_message      text,
  correlation_id     text,
  recovery_case_id   text,
  provider_operation text,
  queued_at          timestamptz(3) NOT NULL DEFAULT now(),
  sent_at            timestamptz(3),
  completed_at       timestamptz(3),
  expires_at         timestamptz(3) NOT NULL,
  UNIQUE (tenant_id, requested_by, idempotency_key)
);
CREATE INDEX command_device_status_idx ON mdm.command (device_id, status);
CREATE INDEX command_status_next_idx ON mdm.command (status, next_attempt_at);
CREATE INDEX command_tenant_queued_idx ON mdm.command (tenant_id, queued_at);

CREATE TABLE mdm.approval (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES mdm.tenant(id) ON DELETE CASCADE,
  command_id  uuid NOT NULL REFERENCES mdm.command(id) ON DELETE CASCADE,
  approver_id text NOT NULL,
  approved    boolean NOT NULL,
  reason      text,
  decided_at  timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE (command_id, approver_id)
);

CREATE TABLE mdm.policy (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES mdm.tenant(id) ON DELETE CASCADE,
  name       text NOT NULL,
  platform   mdm."Platform" NOT NULL,
  ownership  mdm."OwnershipType",
  enabled    boolean NOT NULL DEFAULT true,
  version    integer NOT NULL DEFAULT 1,
  policy     jsonb NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  updated_at timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX policy_tenant_idx ON mdm.policy (tenant_id, platform, enabled);

CREATE TABLE mdm.audit_event (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      uuid NOT NULL REFERENCES mdm.tenant(id) ON DELETE CASCADE,
  device_id      uuid REFERENCES mdm.device(id) ON DELETE SET NULL,
  actor_id       text NOT NULL,
  action         text NOT NULL,
  outcome        mdm."AuditOutcome" NOT NULL,
  reason         text,
  correlation_id text,
  metadata       jsonb,
  prev_hash      text,
  hash           text NOT NULL,
  created_at     timestamptz(3) NOT NULL DEFAULT now()
);
CREATE INDEX audit_tenant_created_idx ON mdm.audit_event (tenant_id, created_at);
CREATE INDEX audit_device_created_idx ON mdm.audit_event (device_id, created_at);

CREATE TABLE mdm.enrollment_session (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES mdm.tenant(id) ON DELETE CASCADE,
  user_id         text NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  platform        mdm."Platform" NOT NULL,
  ownership       mdm."OwnershipType" NOT NULL,
  enrollment_type mdm."EnrollmentType" NOT NULL,
  token_hash      text NOT NULL UNIQUE,
  consent_version text,
  consented_at    timestamptz(3),
  device_id       uuid,
  expires_at      timestamptz(3) NOT NULL,
  consumed_at     timestamptz(3),
  created_at      timestamptz(3) NOT NULL DEFAULT now(),
  -- BYOD transparency: a personal-ownership session cannot exist without recorded consent.
  CONSTRAINT enrollment_byod_requires_consent CHECK (ownership = 'COMPANY' OR (consent_version IS NOT NULL AND consented_at IS NOT NULL))
);
CREATE INDEX enrollment_tenant_expires_idx ON mdm.enrollment_session (tenant_id, expires_at);

CREATE TABLE mdm.outbox (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       uuid NOT NULL REFERENCES mdm.tenant(id) ON DELETE CASCADE,
  topic           text NOT NULL,
  dedupe_key      text NOT NULL UNIQUE,
  payload         jsonb NOT NULL,
  status          mdm."OutboxStatus" NOT NULL DEFAULT 'PENDING',
  attempts        integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz(3) NOT NULL DEFAULT now(),
  last_error      text,
  created_at      timestamptz(3) NOT NULL DEFAULT now(),
  delivered_at    timestamptz(3)
);
CREATE INDEX outbox_status_next_idx ON mdm.outbox (status, next_attempt_at);

CREATE TABLE mdm.provider_event (
  id           text PRIMARY KEY,
  source       text NOT NULL,
  received_at  timestamptz(3) NOT NULL DEFAULT now(),
  processed_at timestamptz(3)
);

-- ---------------------------------------------------------------------------------------------------------------------
-- Audit integrity: events are append-only. The only permitted UPDATE is the FK action that nulls device_id when a device row
-- is removed; DELETE is permitted only inside a retention/offboarding purge that sets mdm.retention_purge = 'on'.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE FUNCTION mdm.audit_event_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_setting('mdm.retention_purge', true) = 'on' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'mdm.audit_event is append-only' USING ERRCODE = '42501';
  END IF;
  IF NEW.device_id IS NULL AND OLD.device_id IS NOT NULL
     AND (NEW.id, NEW.tenant_id, NEW.actor_id, NEW.action, NEW.outcome, NEW.hash, NEW.prev_hash, NEW.created_at, NEW.metadata, NEW.reason, NEW.correlation_id)
         IS NOT DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.actor_id, OLD.action, OLD.outcome, OLD.hash, OLD.prev_hash, OLD.created_at, OLD.metadata, OLD.reason, OLD.correlation_id)
  THEN RETURN NEW; END IF;
  RAISE EXCEPTION 'mdm.audit_event is append-only' USING ERRCODE = '42501';
END $$;
CREATE TRIGGER audit_event_no_update BEFORE UPDATE ON mdm.audit_event FOR EACH ROW EXECUTE FUNCTION mdm.audit_event_immutable();
CREATE TRIGGER audit_event_no_delete BEFORE DELETE ON mdm.audit_event FOR EACH ROW EXECUTE FUNCTION mdm.audit_event_immutable();

-- A command's identity fields cannot be rewritten after creation; only its lifecycle columns move.
CREATE FUNCTION mdm.command_identity_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.tenant_id, NEW.device_id, NEW.command_uuid, NEW.command_type, NEW.requested_by, NEW.nonce, NEW.risk, NEW.queued_at)
     IS DISTINCT FROM (OLD.id, OLD.tenant_id, OLD.device_id, OLD.command_uuid, OLD.command_type, OLD.requested_by, OLD.nonce, OLD.risk, OLD.queued_at) THEN
    RAISE EXCEPTION 'mdm.command identity fields are immutable' USING ERRCODE = '42501';
  END IF;
  -- Terminal states are final: a replayed or late response cannot reopen a completed command.
  IF OLD.status IN ('ACKNOWLEDGED', 'ERROR', 'EXPIRED', 'CANCELLED') AND NEW.status IS DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'mdm.command is in a terminal state' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER command_identity_guard BEFORE UPDATE ON mdm.command FOR EACH ROW EXECUTE FUNCTION mdm.command_identity_immutable();

-- ---------------------------------------------------------------------------------------------------------------------
-- Tenant isolation in the database itself. Every request runs inside a transaction that sets app.tenant_id (see TenantDb);
-- trusted background jobs set app.system = 'on'. FORCE makes the policy apply to the table owner as well.
-- ---------------------------------------------------------------------------------------------------------------------
CREATE FUNCTION mdm.tenant_visible(row_tenant uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT current_setting('app.system', true) = 'on' OR row_tenant::text = current_setting('app.tenant_id', true)
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['device', 'command', 'approval', 'policy', 'audit_event', 'enrollment_session', 'outbox', 'apple_server', 'android_enterprise']
  LOOP
    EXECUTE format('ALTER TABLE mdm.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE mdm.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON mdm.%I USING (mdm.tenant_visible(tenant_id)) WITH CHECK (mdm.tenant_visible(tenant_id))', t);
  END LOOP;
END $$;

ALTER TABLE mdm.tenant ENABLE ROW LEVEL SECURITY;
ALTER TABLE mdm.tenant FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mdm.tenant USING (mdm.tenant_visible(id)) WITH CHECK (mdm.tenant_visible(id));

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mdm_app') THEN
    GRANT USAGE ON SCHEMA mdm TO mdm_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA mdm TO mdm_app;
    REVOKE UPDATE, DELETE ON mdm.audit_event FROM mdm_app;   -- the application role can only append audit events
    GRANT SELECT ON public.users TO mdm_app;                 -- identity and plan are read from the canonical platform tables
    GRANT SELECT ON public.devices TO mdm_app;
    GRANT SELECT ON public.auth_sessions TO mdm_app;
    ALTER DEFAULT PRIVILEGES IN SCHEMA mdm GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO mdm_app;
  END IF;
END $$;
