BEGIN;

CREATE TABLE IF NOT EXISTS billing_plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  subtitle TEXT NOT NULL,
  monthly_usd NUMERIC(10,2) NOT NULL,
  storage_gb INTEGER NOT NULL,
  recovery_cases_limit INTEGER,
  device_tracking_limit INTEGER,
  evidence_export_tier TEXT NOT NULL,
  cloud_backup_gb INTEGER NOT NULL DEFAULT 0,
  priority_support BOOLEAN NOT NULL DEFAULT FALSE,
  api_access BOOLEAN NOT NULL DEFAULT FALSE,
  analytics BOOLEAN NOT NULL DEFAULT FALSE,
  custom_integrations BOOLEAN NOT NULL DEFAULT FALSE,
  revenuecat_entitlement TEXT,
  revenuecat_product_id TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_popular BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pricing_regions (
  country_code TEXT PRIMARY KEY,
  country_name TEXT NOT NULL,
  currency_code TEXT NOT NULL,
  currency_symbol TEXT NOT NULL,
  fx_rate_to_usd NUMERIC(12,6) NOT NULL DEFAULT 1,
  tax_label TEXT DEFAULT 'Tax',
  tax_rate NUMERIC(6,4) NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  plan_id TEXT NOT NULL REFERENCES billing_plans(id),
  status TEXT NOT NULL DEFAULT 'active',
  provider TEXT NOT NULL DEFAULT 'revenuecat',
  provider_customer_id TEXT,
  provider_subscription_id TEXT,
  current_period_start TIMESTAMPTZ,
  current_period_end TIMESTAMPTZ,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS billing_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL,
  subscription_id UUID REFERENCES user_subscriptions(id),
  invoice_number TEXT UNIQUE NOT NULL,
  amount NUMERIC(10,2) NOT NULL,
  currency_code TEXT NOT NULL,
  status TEXT NOT NULL,
  hosted_url TEXT,
  pdf_url TEXT,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS billing_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT,
  category TEXT NOT NULL,
  action TEXT NOT NULL,
  plan_id TEXT,
  provider TEXT,
  status TEXT NOT NULL DEFAULT 'success',
  ip_address TEXT,
  country_code TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS billing_downloadable_packs (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  file_name TEXT NOT NULL,
  file_type TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS revenuecat_webhook_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id TEXT UNIQUE,
  event_type TEXT NOT NULL,
  app_user_id TEXT,
  product_id TEXT,
  entitlement_id TEXT,
  payload JSONB NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO billing_plans (
  id, name, subtitle, monthly_usd, storage_gb, recovery_cases_limit, device_tracking_limit,
  evidence_export_tier, cloud_backup_gb, priority_support, api_access, analytics,
  custom_integrations, revenuecat_entitlement, revenuecat_product_id, sort_order, is_popular
) VALUES
('free','Free','For individuals getting started',0,3,1,1,'Basic',0,false,false,false,false,'free','isave_free',1,false),
('basic','Basic','For personal use',9.99,10,5,5,'Standard',1,false,false,false,false,'basic','isave_basic_monthly',2,false),
('pro','Pro','For professionals & small teams',29.99,20,25,25,'Advanced',50,true,true,true,false,'pro','isave_pro_monthly',3,true),
('enterprise','Enterprise','For agencies & organizations',99.99,110,NULL,NULL,'Forensic',500,true,true,true,true,'enterprise','isave_enterprise_monthly',4,false)
ON CONFLICT (id) DO UPDATE SET
  monthly_usd=EXCLUDED.monthly_usd,
  storage_gb=EXCLUDED.storage_gb,
  updated_at=now();

INSERT INTO pricing_regions (country_code, country_name, currency_code, currency_symbol, fx_rate_to_usd, tax_label, tax_rate) VALUES
('US','United States','USD','$',1,'Sales tax',0),
('CA','Canada','CAD','C$',1.36,'GST/HST',0.05),
('GB','United Kingdom','GBP','£',0.79,'VAT',0.20),
('EU','European Union','EUR','€',0.92,'VAT',0.20),
('NG','Nigeria','NGN','₦',1500,'VAT',0.075),
('GH','Ghana','GHS','GH₵',13.5,'VAT',0.125),
('ZA','South Africa','ZAR','R',18.5,'VAT',0.15),
('IN','India','INR','₹',83.2,'GST',0.18)
ON CONFLICT (country_code) DO UPDATE SET
  currency_code=EXCLUDED.currency_code,
  currency_symbol=EXCLUDED.currency_symbol,
  fx_rate_to_usd=EXCLUDED.fx_rate_to_usd,
  updated_at=now();

INSERT INTO billing_downloadable_packs (id, title, description, file_name, file_type) VALUES
('plan-comparison','Plan Comparison (PDF)','Detailed feature comparison','plan-comparison.pdf','application/pdf'),
('pricing-guide','Pricing Guide (PDF)','Complete pricing information','pricing-guide.pdf','application/pdf'),
('api-documentation','API Documentation (PDF)','Integration and API reference','api-documentation.pdf','application/pdf'),
('security-whitepaper','Security Whitepaper (PDF)','Security and compliance overview','security-whitepaper.pdf','application/pdf')
ON CONFLICT (id) DO NOTHING;

COMMIT;
