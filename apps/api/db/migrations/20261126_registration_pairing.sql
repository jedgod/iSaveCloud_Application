-- R8.3 follow-up: QR pairing for the registration location. Additive and idempotent.
--
-- A phone that is signed in to the owner's account but does not hold the registered device's id (for example a phone registered through the web
-- USB path) proves it is at the registration screen by scanning a one-time code shown there. The code is random, short-lived, bound to one device and
-- one account, stored only as a hash, and consumed with the insert of the registration location in the same transaction.
-- The scan proves presence at the screen and the account; it does NOT prove the scanning phone is the registered device, and the record says so
-- (paired_scan = true, attestation UNATTESTED).

CREATE TABLE IF NOT EXISTS device_registration_pairings (
  id          TEXT PRIMARY KEY,
  "deviceId"  TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  "userId"    TEXT NOT NULL,
  code_hash   TEXT NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  used_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_device_registration_pairings_device ON device_registration_pairings ("deviceId");

ALTER TABLE device_registration_locations ADD COLUMN IF NOT EXISTS paired_scan BOOLEAN NOT NULL DEFAULT FALSE;

-- The immutability trigger now covers the new column too.
CREATE OR REPLACE FUNCTION device_registration_locations_immutable() RETURNS trigger AS $$
BEGIN
  IF (NEW.id, NEW."deviceId", NEW."userId", NEW.lat, NEW.lng, NEW.accuracy_m, NEW."capturedAt", NEW."recordedAt", NEW.source, NEW.method,
      NEW.consent_version, NEW.consent_at, NEW.attestation, NEW.r6_key_id, NEW.trust_state, NEW.trust_risk, NEW.paired_scan)
     IS DISTINCT FROM
     (OLD.id, OLD."deviceId", OLD."userId", OLD.lat, OLD.lng, OLD.accuracy_m, OLD."capturedAt", OLD."recordedAt", OLD.source, OLD.method,
      OLD.consent_version, OLD.consent_at, OLD.attestation, OLD.r6_key_id, OLD.trust_state, OLD.trust_risk, OLD.paired_scan) THEN
    RAISE EXCEPTION 'registration location is immutable' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
