CREATE TABLE IF NOT EXISTS billing_plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tier TEXT NOT NULL,
  description TEXT NOT NULL,
  monthly_usd_cents INTEGER NOT NULL,
  yearly_usd_cents INTEGER NOT NULL,
  included_storage_gb INTEGER NOT NULL DEFAULT 5,
  included_devices INTEGER NOT NULL DEFAULT 1,
  included_card_slots INTEGER NOT NULL DEFAULT 1,
  is_enterprise BOOLEAN NOT NULL DEFAULT FALSE,
  features JSONB NOT NULL DEFAULT '[]',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS billing_addons (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  monthly_usd_cents INTEGER NOT NULL,
  unit_label TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  plan_id TEXT NOT NULL REFERENCES billing_plans(id),
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  billing_interval TEXT NOT NULL DEFAULT 'monthly',
  currency TEXT NOT NULL DEFAULT 'USD',
  region_code TEXT,
  next_billing_at TIMESTAMPTZ,
  stripe_customer_id TEXT,
  stripe_subscription_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS billing_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  subscription_id UUID REFERENCES user_subscriptions(id),
  invoice_number TEXT NOT NULL UNIQUE,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PAID',
  hosted_invoice_url TEXT,
  pdf_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS billing_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT,
  category TEXT NOT NULL,
  plan_id TEXT,
  currency TEXT,
  region_code TEXT,
  metadata JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO billing_plans (id, name, tier, description, monthly_usd_cents, yearly_usd_cents, included_storage_gb, included_devices, included_card_slots, is_enterprise, features)
VALUES
('free', 'Free Recovery Vault', 'FREE', 'Basic protected vault for one device and one card slot.', 0, 0, 2, 1, 1, false, '["1 registered device", "1 free debit or credit card slot", "Basic ownership proof vault", "Manual evidence export", "Community support"]'),
('personal', 'Personal Secure', 'PERSONAL', 'Full protection for individual users and families starting recovery workflows.', 799, 7900, 50, 3, 5, false, '["3 registered devices", "50 GB encrypted storage", "Lost Mode evidence timeline", "Police report generator", "Secure sharing links", "Email support"]'),
('family', 'Family Recovery', 'FAMILY', 'Shared protection for household devices, emergency contacts, and recovery access.', 1499, 14900, 200, 10, 15, false, '["10 registered devices", "200 GB encrypted storage", "Family emergency contacts", "Advanced recovery reports", "Insurance export bundle", "Priority support"]'),
('pro', 'Pro Evidence Plus', 'PRO', 'Advanced device recovery, forensic exports, and identity-vault workflows.', 2499, 24900, 1000, 25, 50, false, '["25 registered devices", "1 TB encrypted storage", "Full evidence ZIP bundles", "Audit dashboard", "Chain-of-custody hashes", "Advanced file viewer", "Priority recovery support"]'),
('enterprise', 'Enterprise Command', 'ENTERPRISE', 'Fleet-grade recovery, compliance, RBAC, MDM-ready workflows, and custom retention.', 9999, 99900, 5000, 250, 500, true, '["250+ registered devices", "5 TB encrypted storage", "Admin RBAC", "SAML/SSO ready", "Policy controls", "SIEM export", "Dedicated support", "Custom legal retention"]')
ON CONFLICT (id) DO NOTHING;

INSERT INTO billing_addons (id, name, description, monthly_usd_cents, unit_label)
VALUES
('extra_card_slot', 'Additional card slot', 'Add one extra debit or credit card slot.', 299, 'per card / month'),
('extra_device', 'Additional registered device', 'Add another protected device to the account.', 199, 'per device / month'),
('extra_storage_100gb', 'Extra encrypted storage', 'Add 100 GB encrypted cloud storage.', 499, 'per 100 GB / month'),
('law_enforcement_bundle', 'Law enforcement bundle', 'Generate advanced police, insurance, and legal bundles.', 999, 'per month')
ON CONFLICT (id) DO NOTHING;
