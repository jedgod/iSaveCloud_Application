const schemaSql = `
CREATE TABLE IF NOT EXISTS operations_settings (
  key TEXT PRIMARY KEY, value JSONB NOT NULL, updated_by TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS operations_records (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, owner_id TEXT NOT NULL, owner_name TEXT NOT NULL,
  payload JSONB NOT NULL, status TEXT NOT NULL DEFAULT 'PENDING', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), reviewed_by TEXT, reviewed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS operations_records_kind_created ON operations_records(kind, created_at DESC);
CREATE TABLE IF NOT EXISTS operations_audit (
  id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, actor_name TEXT NOT NULL, action TEXT NOT NULL,
  target TEXT NOT NULL, detail JSONB NOT NULL DEFAULT '{}', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS admin_workflows (
  id TEXT PRIMARY KEY, name VARCHAR(120) NOT NULL, description VARCHAR(500), trigger_type VARCHAR(80) NOT NULL,
  trigger_config JSONB NOT NULL DEFAULT '{}'::jsonb, conditions JSONB NOT NULL DEFAULT '[]'::jsonb,
  actions JSONB NOT NULL DEFAULT '[]'::jsonb, enabled BOOLEAN NOT NULL DEFAULT FALSE, requires_approval BOOLEAN NOT NULL DEFAULT TRUE,
  version INTEGER NOT NULL DEFAULT 1, created_by TEXT NOT NULL, updated_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_admin_workflows_enabled_trigger ON admin_workflows(enabled,trigger_type);
CREATE TABLE IF NOT EXISTS admin_workflow_runs (
  id TEXT PRIMARY KEY, workflow_id TEXT NOT NULL REFERENCES admin_workflows(id) ON DELETE RESTRICT,
  status VARCHAR(40) NOT NULL DEFAULT 'PENDING_APPROVAL' CHECK(status IN ('PENDING_APPROVAL','APPROVED','QUEUED','RUNNING','COMPLETED','FAILED','CANCELLED')),
  trigger_event_id TEXT, requested_by TEXT NOT NULL, approved_by TEXT, execution_result JSONB, error_code VARCHAR(80), error_message VARCHAR(500),
  started_at TIMESTAMPTZ, completed_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_admin_workflow_runs_status ON admin_workflow_runs(status,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_workflow_runs_workflow ON admin_workflow_runs(workflow_id,created_at DESC);
CREATE TABLE IF NOT EXISTS admin_workspace_events (
  id TEXT PRIMARY KEY,event_type VARCHAR(100) NOT NULL,source_module VARCHAR(80) NOT NULL,actor_id TEXT,target_id TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,correlation_id TEXT,created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_workspace_events_type_date ON admin_workspace_events(event_type,created_at DESC);
CREATE TABLE IF NOT EXISTS admin_workspace_outbox (
  id TEXT PRIMARY KEY,event_id TEXT NOT NULL REFERENCES admin_workspace_events(id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','PROCESSING','PUBLISHED','FAILED')),
  attempts INTEGER NOT NULL DEFAULT 0,available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),locked_at TIMESTAMPTZ,locked_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),published_at TIMESTAMPTZ,UNIQUE(event_id)
);
CREATE INDEX IF NOT EXISTS idx_workspace_outbox_pending ON admin_workspace_outbox(available_at) WHERE status IN ('PENDING','FAILED');
ALTER TABLE admin_workspace_outbox ADD COLUMN IF NOT EXISTS lease_until TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS last_error TEXT;
ALTER TABLE admin_workflow_runs ADD COLUMN IF NOT EXISTS idempotency_key TEXT, ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0, ADD COLUMN IF NOT EXISTS lease_owner TEXT, ADD COLUMN IF NOT EXISTS lease_until TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_workflow_run_idempotency ON admin_workflow_runs(idempotency_key);
CREATE TABLE IF NOT EXISTS admin_workflow_queue (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL UNIQUE REFERENCES admin_workflow_runs(id) ON DELETE CASCADE,
  status VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING','PROCESSING','COMPLETED','FAILED')),
  available_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), locked_by TEXT, lease_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_admin_workflow_queue_ready ON admin_workflow_queue(status,available_at);
CREATE TABLE IF NOT EXISTS operations_invitations (
  id TEXT PRIMARY KEY, email TEXT NOT NULL, role TEXT NOT NULL, token_hash TEXT UNIQUE NOT NULL,
  invited_by TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL, accepted_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS operations_alert_status (
  alert_key TEXT PRIMARY KEY, status TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE SEQUENCE IF NOT EXISTS operations_invoice_number;
CREATE TABLE IF NOT EXISTS operations_invoices (
  id TEXT PRIMARY KEY, number TEXT UNIQUE NOT NULL, user_id TEXT NOT NULL, customer_name TEXT NOT NULL, customer_email TEXT NOT NULL,
  plan_id TEXT, amount_cents INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'PENDING', description TEXT NOT NULL DEFAULT '',
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), due_at TIMESTAMPTZ NOT NULL, paid_at TIMESTAMPTZ, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT NOT NULL, refund_requested_by TEXT
);
CREATE INDEX IF NOT EXISTS operations_invoices_issued ON operations_invoices(issued_at DESC);
CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text, user_id TEXT NOT NULL, subject TEXT NOT NULL, message TEXT NOT NULL,
  priority TEXT DEFAULT 'standard', status TEXT DEFAULT 'open', created_at TIMESTAMP DEFAULT now(), updated_at TIMESTAMP DEFAULT now()
);
ALTER TABLE support_tickets ADD COLUMN IF NOT EXISTS ticket_no BIGSERIAL, ADD COLUMN IF NOT EXISTS category TEXT,
  ADD COLUMN IF NOT EXISTS assignee_id TEXT, ADD COLUMN IF NOT EXISTS escalated_at TIMESTAMP, ADD COLUMN IF NOT EXISTS escalated_by TEXT,
  ADD COLUMN IF NOT EXISTS escalation_reason TEXT, ADD COLUMN IF NOT EXISTS first_response_at TIMESTAMP, ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMP;
CREATE TABLE IF NOT EXISTS operations_ticket_replies (
  id TEXT PRIMARY KEY, ticket_id TEXT NOT NULL, author_id TEXT NOT NULL, author_name TEXT NOT NULL, body TEXT NOT NULL,
  internal BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS operations_ticket_replies_ticket ON operations_ticket_replies(ticket_id, created_at);
CREATE TABLE IF NOT EXISTS operations_saved_searches (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, name TEXT NOT NULL, filters JSONB NOT NULL DEFAULT '{}', alert BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE OR REPLACE FUNCTION operations_audit_append_only() RETURNS trigger AS $fn$
BEGIN
  RAISE EXCEPTION 'Audit entries are append-only and cannot be changed or deleted';
END;
$fn$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS operations_audit_append_only ON operations_audit;
CREATE TRIGGER operations_audit_append_only BEFORE UPDATE OR DELETE ON operations_audit
  FOR EACH ROW EXECUTE PROCEDURE operations_audit_append_only();
CREATE TABLE IF NOT EXISTS operations_webhook_deliveries (
  id TEXT PRIMARY KEY, webhook_id TEXT NOT NULL, event_id TEXT NOT NULL, event TEXT NOT NULL, status TEXT NOT NULL,
  http_status INTEGER, error TEXT, attempt INTEGER NOT NULL DEFAULT 1, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS operations_webhook_deliveries_created ON operations_webhook_deliveries(created_at DESC);
CREATE INDEX IF NOT EXISTS operations_webhook_deliveries_event ON operations_webhook_deliveries(event_id);
CREATE TABLE IF NOT EXISTS operations_teams (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, created_by TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS operations_teams_name_lower ON operations_teams(lower(name));
CREATE TABLE IF NOT EXISTS operations_user_teams (
  user_id TEXT PRIMARY KEY, team_id TEXT NOT NULL REFERENCES operations_teams(id) ON DELETE CASCADE
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS storage_limit_gb NUMERIC;
ALTER TABLE users ADD COLUMN IF NOT EXISTS operations_suspended BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS operations_lookup_grants (
  id TEXT PRIMARY KEY, staff_id TEXT NOT NULL, user_id TEXT NOT NULL, method TEXT NOT NULL, reference TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS operations_lookup_grants_lookup ON operations_lookup_grants(staff_id,user_id,expires_at);
CREATE SEQUENCE IF NOT EXISTS operations_incident_seq;
CREATE TABLE IF NOT EXISTS operations_incidents (
  id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, title TEXT NOT NULL, severity TEXT NOT NULL, service TEXT NOT NULL, region TEXT,
  status TEXT NOT NULL DEFAULT 'INVESTIGATING', customer_update TEXT NOT NULL DEFAULT 'NOT_STARTED', escalation_channel TEXT,
  owner_id TEXT, owner_name TEXT, affected_customers INTEGER NOT NULL DEFAULT 0, created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), resolved_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS operations_incidents_created ON operations_incidents(created_at DESC);
CREATE TABLE IF NOT EXISTS operations_incident_updates (
  id TEXT PRIMARY KEY, incident_id TEXT NOT NULL REFERENCES operations_incidents(id) ON DELETE CASCADE, author_id TEXT, author_name TEXT,
  body TEXT NOT NULL, customer_facing BOOLEAN NOT NULL DEFAULT false, status_to TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS operations_incident_updates_incident ON operations_incident_updates(incident_id,created_at DESC);
CREATE TABLE IF NOT EXISTS operations_handoffs (
  id TEXT PRIMARY KEY, from_id TEXT NOT NULL, from_name TEXT, to_id TEXT NOT NULL, to_name TEXT, summary TEXT, status TEXT NOT NULL DEFAULT 'PENDING',
  snapshot JSONB NOT NULL DEFAULT '{}', checklist JSONB NOT NULL DEFAULT '{}', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), acknowledged_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS operations_handoffs_created ON operations_handoffs(created_at DESC);
CREATE TABLE IF NOT EXISTS operations_handoff_notes (
  id TEXT PRIMARY KEY, author_id TEXT NOT NULL, author_name TEXT, body TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS operations_staff_status (
  user_id TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'AVAILABLE', updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS operations_region_coverage (
  region_code TEXT PRIMARY KEY, staffed BOOLEAN NOT NULL DEFAULT false, hours_weekly INTEGER NOT NULL DEFAULT 0, note TEXT, updated_by TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS operations_messages (
  id TEXT PRIMARY KEY, subject TEXT NOT NULL, body TEXT NOT NULL, channel TEXT NOT NULL, audience TEXT NOT NULL, recipients INTEGER,
  template_id TEXT, owner_id TEXT NOT NULL, owner_name TEXT, status TEXT NOT NULL DEFAULT 'DRAFT', delivery_status TEXT NOT NULL DEFAULT 'NOT_SENT',
  scheduled_at TIMESTAMPTZ, reviewed_by TEXT, reviewed_at TIMESTAMPTZ, review_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS operations_messages_created ON operations_messages(created_at DESC);
CREATE TABLE IF NOT EXISTS operations_templates (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, channels TEXT[] NOT NULL, subject TEXT NOT NULL, body TEXT NOT NULL, updated_by TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO operations_templates(id,name,channels,subject,body,updated_by) VALUES
 ('tpl-incident-resolved','Service Update - Incident Resolved','{Email,In-App,Status Page}','Service Update: Issue Resolved','Hi there,

The issue affecting iSaveCloud has been resolved and services are operating normally. Thank you for your patience.

If you continue to experience problems, please visit the Help Center or contact our support team.','iSaveCloud Support'),
 ('tpl-maintenance','Scheduled Maintenance Notice','{Email}','Scheduled Maintenance','Hi there,

We will perform scheduled maintenance. Some features may be briefly unavailable. Your files remain safe and no action is needed.

Thank you for your understanding.','iSaveCloud Support'),
 ('tpl-feature','New Feature Announcement','{Email,In-App}','New in iSaveCloud','Hi there,

We have added something new to iSaveCloud. Open the app to take a look.

Thank you for being part of the community.','iSaveCloud Support'),
 ('tpl-security','Account Security Reminder','{Email}','A reminder to keep your account secure','Hi there,

We recommend turning on two-step verification and using a unique password. iSaveCloud will never ask for your password or verification codes by email or chat.','iSaveCloud Support')
ON CONFLICT (id) DO NOTHING;
CREATE TABLE IF NOT EXISTS operations_kb_articles (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, category TEXT NOT NULL, summary TEXT NOT NULL, body TEXT NOT NULL, read_minutes INTEGER NOT NULL DEFAULT 3,
  status TEXT NOT NULL DEFAULT 'APPROVED', views INTEGER NOT NULL DEFAULT 0, updated_by TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS operations_kb_feedback (
  article_id TEXT NOT NULL REFERENCES operations_kb_articles(id) ON DELETE CASCADE, user_id TEXT NOT NULL, helpful BOOLEAN NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(article_id,user_id)
);
CREATE TABLE IF NOT EXISTS operations_kb_suggestions (
  id TEXT PRIMARY KEY, article_id TEXT, title TEXT NOT NULL, category TEXT NOT NULL, body TEXT NOT NULL, note TEXT, owner_id TEXT NOT NULL, owner_name TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING', reviewed_by TEXT, reviewed_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
INSERT INTO operations_kb_articles(id,title,category,summary,body,read_minutes,updated_by) VALUES
 ('kb-sync-paused','Resolve a paused sync','Storage & Sync','Identify and fix common reasons a sync may be paused, including network, storage and account issues.','1. Confirm the customer has a stable internet connection.
2. Check the app is up to date.
3. Check available storage against the plan limit; a full account pauses uploads.
4. Confirm the correct account is signed in.
5. Ask the customer to pause and resume sync, then sign out and back in.
6. If it continues, collect app logs and escalate with the case ID.',5,'iSaveCloud Support'),
 ('kb-reset-password','Reset a customer password','Account Access','Guide a customer through password recovery without handling their credentials.','1. Verify identity through the approved process first.
2. Direct the customer to the Forgot password page. They must open the emailed link themselves.
3. Never ask for, receive or set a password, reset token or verification code.
4. If the email does not arrive, check spam, then confirm the address with the customer.
5. Record the outcome on the case.',4,'iSaveCloud Support'),
 ('kb-shared-folder','Help with shared folder access','Sharing & Recovery','Troubleshoot links that are expired, revoked or limited to specific people.','1. Open Sharing & Recovery and find the link by case reference.
2. Check whether it is expired, revoked or limited to specific recipients.
3. To change a link, record customer consent and verify identity, then submit a request for supervisor approval.
4. Public links with no expiry should be reviewed for security.',4,'iSaveCloud Support'),
 ('kb-storage-usage','Check storage usage and limits','Storage & Sync','Explain how usage is measured and when to request a quota increase.','1. Verify identity, then open Storage Assistance and look up the customer.
2. Review usage by category and the 30 day trend.
3. Suggest freeing space before requesting a quota increase.
4. Quota increases need customer confirmation and supervisor approval and are not instant.',4,'iSaveCloud Support'),
 ('kb-payment-method','Update a payment method','Billing & Plans','Point customers to the right place to change how they pay.','1. Ask the customer to open Billing in their account.
2. They can update the payment method there.
3. Never ask for full card numbers in chat or email.
4. Refunds and billing changes are handled by administrators.',3,'iSaveCloud Support'),
 ('kb-recover-deleted','Recover deleted files','Sharing & Recovery','Check whether a deleted file can be restored and how to request it.','1. Verify identity and record the customer consent.
2. Open Sharing & Recovery, File Recovery tab, and find the file.
3. Files can be restored within the retention period after deletion.
4. Submit a restore request. A supervisor must approve it before the file returns.',6,'iSaveCloud Support'),
 ('kb-desktop-issues','Troubleshoot desktop app issues','Mobile & Desktop','First checks for desktop and mobile apps that will not start, sign in or sync.','1. Confirm the app version and update if needed.
2. Restart the app and the device.
3. Check the device is still listed and trusted in the customer account.
4. Collect app logs before escalating.',7,'iSaveCloud Support'),
 ('kb-two-factor','Manage two-step authentication','Security & Privacy','Help customers turn on, use and recover two-step verification safely.','1. Customers set up two-step verification in their security settings.
2. Never ask for a verification code or backup code.
3. If a customer is locked out, verify identity and escalate through the security channel; staff cannot disable it directly.',4,'iSaveCloud Support')
ON CONFLICT (id) DO NOTHING;
-- Staff User Mgt: customer notes, satisfaction, supervised customer actions, coaching, access reviews, onboarding, announcements, alerts
CREATE TABLE IF NOT EXISTS operations_customer_notes (
  id TEXT PRIMARY KEY, customer_id TEXT NOT NULL, author_id TEXT NOT NULL, author_name TEXT, body TEXT NOT NULL,
  pinned BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS operations_customer_notes_customer ON operations_customer_notes(customer_id, created_at DESC);
CREATE TABLE IF NOT EXISTS operations_ticket_ratings (
  ticket_id TEXT PRIMARY KEY, user_id TEXT NOT NULL, staff_id TEXT, rating SMALLINT NOT NULL CHECK (rating IN (-1, 1)), comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS operations_ticket_ratings_staff ON operations_ticket_ratings(staff_id, created_at DESC);
CREATE TABLE IF NOT EXISTS operations_customer_requests (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, customer_id TEXT NOT NULL, ticket_ref TEXT, reason TEXT NOT NULL,
  requested_by TEXT NOT NULL, requested_by_name TEXT, status TEXT NOT NULL DEFAULT 'PENDING',
  decided_by TEXT, decided_by_name TEXT, decided_at TIMESTAMPTZ, decision_note TEXT, result TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS operations_customer_requests_status ON operations_customer_requests(status, created_at DESC);
CREATE TABLE IF NOT EXISTS operations_staff_feedback (
  id TEXT PRIMARY KEY, staff_id TEXT NOT NULL, author_id TEXT NOT NULL, author_name TEXT, kind TEXT NOT NULL, body TEXT NOT NULL,
  due_on DATE, done_at TIMESTAMPTZ, acknowledged_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS operations_staff_feedback_staff ON operations_staff_feedback(staff_id, created_at DESC);
CREATE TABLE IF NOT EXISTS operations_access_reviews (
  id TEXT PRIMARY KEY, staff_id TEXT NOT NULL, reviewer_id TEXT NOT NULL, reviewer_name TEXT, decision TEXT NOT NULL,
  role TEXT, permissions JSONB NOT NULL DEFAULT '[]', note TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS operations_access_reviews_staff ON operations_access_reviews(staff_id, created_at DESC);
CREATE TABLE IF NOT EXISTS operations_staff_checklist (
  user_id TEXT NOT NULL, item TEXT NOT NULL, done_by TEXT, done_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (user_id, item)
);
CREATE TABLE IF NOT EXISTS operations_announcements (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, tone TEXT NOT NULL DEFAULT 'info', author_id TEXT NOT NULL, author_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ, archived_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS operations_announcement_reads (
  announcement_id TEXT NOT NULL REFERENCES operations_announcements(id) ON DELETE CASCADE, user_id TEXT NOT NULL,
  read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY (announcement_id, user_id)
);
CREATE TABLE IF NOT EXISTS operations_staff_alert_acks (
  key TEXT PRIMARY KEY, acked_by TEXT NOT NULL, acked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;
const defaults = {
  maintenance: false,
  uploadsEnabled: true,
  sharingEnabled: true,
  retentionDays: 365,
};
module.exports = {schemaSql, defaults};
