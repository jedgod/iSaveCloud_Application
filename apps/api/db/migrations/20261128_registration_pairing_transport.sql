-- R8.6 NFC pairing. Additive and idempotent.
-- NFC is only a transport for the same one-time pairing code the QR carries. A pairing row now records which transport it was issued for, so a code issued
-- for a QR cannot be redeemed as an NFC tap and vice versa, and an NFC code gets a shorter life (5 minutes, set in the service). Nothing about the code,
-- its hash or its single use changes.
ALTER TABLE device_registration_pairings ADD COLUMN IF NOT EXISTS transport TEXT NOT NULL DEFAULT 'QR';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'device_registration_pairings_transport_check') THEN
    ALTER TABLE device_registration_pairings ADD CONSTRAINT device_registration_pairings_transport_check CHECK (transport IN ('QR','NFC'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_device_registration_pairings_code ON device_registration_pairings (code_hash) WHERE used_at IS NULL;
