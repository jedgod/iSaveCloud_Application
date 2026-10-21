CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  email_verified BOOLEAN DEFAULT false,
  plan TEXT DEFAULT 'trial',
  subscription_status TEXT DEFAULT 'trialing',
  trial_started_at TIMESTAMP DEFAULT now(),
  trial_expires_at TIMESTAMP DEFAULT (now() + interval '30 days'),
  storage_limit_gb INTEGER DEFAULT 3,
  max_devices INTEGER DEFAULT 1,
  max_recovery_cases INTEGER DEFAULT 1,
  revenuecat_customer_id TEXT,
  created_at TIMESTAMP DEFAULT now(),
  updated_at TIMESTAMP DEFAULT now()
);

CREATE TABLE IF NOT EXISTS devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_name TEXT NOT NULL,
  device_type TEXT NOT NULL DEFAULT 'phone',
  registration_source TEXT NOT NULL DEFAULT 'manual',
  brand TEXT,
  model TEXT,
  model_number TEXT,
  os_family TEXT,
  os_version TEXT,
  imei_encrypted TEXT,
  imei_hash TEXT,
  esn_encrypted TEXT,
  serial_number_encrypted TEXT,
  storage_capacity TEXT,
  color TEXT,
  carrier TEXT,
  device_image_url TEXT DEFAULT '/devices/generic-phone.png',
  trust_status TEXT DEFAULT 'pending',
  created_at TIMESTAMP DEFAULT now(),
  updated_at TIMESTAMP DEFAULT now()
);

CREATE TABLE IF NOT EXISTS activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  description TEXT,
  severity TEXT DEFAULT 'info',
  created_at TIMESTAMP DEFAULT now()
);

CREATE TABLE IF NOT EXISTS recovery_cases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id UUID REFERENCES devices(id) ON DELETE SET NULL,
  status TEXT DEFAULT 'open',
  case_number TEXT UNIQUE DEFAULT ('RC-' || upper(substr(gen_random_uuid()::text,1,8))),
  created_at TIMESTAMP DEFAULT now()
);

CREATE TABLE IF NOT EXISTS device_catalog (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_type TEXT NOT NULL,
  brand TEXT NOT NULL,
  model TEXT NOT NULL,
  model_number TEXT,
  tac_prefix TEXT,
  os_family TEXT,
  image_url TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT now()
);

INSERT INTO device_catalog(device_type, brand, model, model_number, tac_prefix, os_family, image_url)
VALUES
('phone','Apple','iPhone 14','A2649','35912345','iOS','/devices/apple-iphone-14.png'),
('phone','Apple','iPhone 14 Pro Max','A2894','35860401','iOS','/devices/apple-iphone-14-pro-max.png'),
('phone','Samsung','Galaxy S24 Ultra','SM-S928U','35012345','Android','/devices/samsung-s24-ultra.png'),
('laptop','Apple','MacBook Pro','MacBookPro18,3',NULL,'macOS','/devices/macbook-pro.png'),
('laptop','Dell','XPS 13','XPS-13',NULL,'Windows','/devices/dell-xps-13.png')
ON CONFLICT DO NOTHING;
