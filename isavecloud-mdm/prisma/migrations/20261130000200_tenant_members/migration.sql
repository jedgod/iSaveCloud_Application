-- Tenant members. A tenant's owner is always a member; an APPROVER can approve critical commands (such as a full erase) requested by someone else.
-- Dual control needs a second authenticated account, so a single-owner tenant cannot erase a device until an approver has been added.
CREATE TYPE mdm."MemberRole" AS ENUM ('OWNER', 'APPROVER');

CREATE TABLE mdm.tenant_member (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id  uuid NOT NULL REFERENCES mdm.tenant(id) ON DELETE CASCADE,
  user_id    text NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  role       mdm."MemberRole" NOT NULL,
  added_by   text NOT NULL,
  created_at timestamptz(3) NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id)
);

ALTER TABLE mdm.tenant_member ENABLE ROW LEVEL SECURITY;
ALTER TABLE mdm.tenant_member FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON mdm.tenant_member USING (mdm.tenant_visible(tenant_id)) WITH CHECK (mdm.tenant_visible(tenant_id));

-- Every existing tenant owner becomes an OWNER member.
INSERT INTO mdm.tenant_member (tenant_id, user_id, role, added_by) SELECT id, organization_id, 'OWNER', organization_id FROM mdm.tenant ON CONFLICT DO NOTHING;

-- Approvals only count from a member other than the requester; the database refuses a self-approval outright.
CREATE FUNCTION mdm.approval_not_self() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE requester text;
BEGIN
  SELECT requested_by INTO requester FROM mdm.command WHERE id = NEW.command_id;
  IF requester = NEW.approver_id THEN RAISE EXCEPTION 'A command cannot be approved by its requester' USING ERRCODE = '42501'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER approval_no_self BEFORE INSERT ON mdm.approval FOR EACH ROW EXECUTE FUNCTION mdm.approval_not_self();

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'mdm_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON mdm.tenant_member TO mdm_app;
  END IF;
END $$;
