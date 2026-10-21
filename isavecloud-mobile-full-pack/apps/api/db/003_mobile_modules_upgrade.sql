CREATE TABLE IF NOT EXISTS family_contacts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'trusted_contact',
  status TEXT NOT NULL DEFAULT 'pending',
  can_recover BOOLEAN DEFAULT false,
  created_at TIMESTAMP DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mobile_activity_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'info',
  created_at TIMESTAMP DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mobile_user_settings (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  biometric BOOLEAN DEFAULT true,
  lost_mode_alerts BOOLEAN DEFAULT true,
  location_heartbeat BOOLEAN DEFAULT true,
  trusted_contact_alerts BOOLEAN DEFAULT true,
  evidence_auto_backup BOOLEAN DEFAULT false,
  two_factor BOOLEAN DEFAULT true,
  updated_at TIMESTAMP DEFAULT now()
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  priority TEXT DEFAULT 'standard',
  status TEXT DEFAULT 'open',
  created_at TIMESTAMP DEFAULT now(),
  updated_at TIMESTAMP DEFAULT now()
);
