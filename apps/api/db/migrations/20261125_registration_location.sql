-- R8.3 Device Registration Location and Origin Tracking (DRLOT). Additive and idempotent.
--
-- One row per registered device, written once, at registration, with the person's consent, from a position the device (or the browser on
-- the registering computer) actually reported. It is deliberately NOT part of device_locations:
--   * routine location-history retention (LOCATION_RETENTION_DAYS) and "erase location history" never touch routine history rows here
--   * it is never filled in from a later GPS report (those are labelled "First Known Location" at read time and are not stored here)
--   * it lives exactly as long as the device stays registered (ON DELETE CASCADE) unless the person deletes it first
--   * a legal hold blocks deleting the row, deleting the device that owns it and the privacy erase, until the hold is released
-- Coordinates, accuracy and the capture time are exactly what the device reported. Nothing is geocoded, rounded up or invented, and
-- accuracy stays NULL when the device did not report one. No address is stored.

CREATE TABLE IF NOT EXISTS device_registration_locations (
  id               TEXT PRIMARY KEY,
  "deviceId"       TEXT NOT NULL UNIQUE REFERENCES devices(id) ON DELETE CASCADE,
  "userId"         TEXT NOT NULL,
  lat              DOUBLE PRECISION NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng              DOUBLE PRECISION NOT NULL CHECK (lng BETWEEN -180 AND 180),
  accuracy_m       DOUBLE PRECISION CHECK (accuracy_m IS NULL OR accuracy_m >= 0),
  "capturedAt"     TIMESTAMPTZ NOT NULL,
  "recordedAt"     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- who produced the fix: the phone's own GPS (app), the phone's last fix read over USB, or the browser on the registering computer
  source           TEXT NOT NULL CHECK (source IN ('DEVICE_GPS', 'DEVICE_USB', 'BROWSER_GEOLOCATION')),
  method           TEXT NOT NULL CHECK (method IN ('AUTO_DETECT', 'USB', 'QR', 'NFC', 'MANUAL')),
  consent_version  TEXT NOT NULL,
  consent_at       TIMESTAMPTZ NOT NULL,
  -- R6: SIGNED when the request carried a verified device signature (key id recorded); UNATTESTED when the device had no key yet
  attestation      TEXT NOT NULL CHECK (attestation IN ('SIGNED', 'UNATTESTED')),
  r6_key_id        TEXT,
  -- R7: the trust record at the moment of capture (NULL when the device had none)
  trust_state      TEXT,
  trust_risk       INTEGER,
  legal_hold       BOOLEAN NOT NULL DEFAULT FALSE,
  legal_hold_reason TEXT,
  legal_hold_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_device_registration_locations_user ON device_registration_locations ("userId");

-- Immutable: the position, accuracy, time, source and consent can never be changed after the fact. Only the legal-hold fields may change.
CREATE OR REPLACE FUNCTION device_registration_locations_immutable() RETURNS trigger AS $$
BEGIN
  IF (NEW.id, NEW."deviceId", NEW."userId", NEW.lat, NEW.lng, NEW.accuracy_m, NEW."capturedAt", NEW."recordedAt", NEW.source, NEW.method,
      NEW.consent_version, NEW.consent_at, NEW.attestation, NEW.r6_key_id, NEW.trust_state, NEW.trust_risk)
     IS DISTINCT FROM
     (OLD.id, OLD."deviceId", OLD."userId", OLD.lat, OLD.lng, OLD.accuracy_m, OLD."capturedAt", OLD."recordedAt", OLD.source, OLD.method,
      OLD.consent_version, OLD.consent_at, OLD.attestation, OLD.r6_key_id, OLD.trust_state, OLD.trust_risk) THEN
    RAISE EXCEPTION 'registration location is immutable' USING ERRCODE = '23000';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS device_registration_locations_immutable ON device_registration_locations;
CREATE TRIGGER device_registration_locations_immutable BEFORE UPDATE ON device_registration_locations
  FOR EACH ROW EXECUTE FUNCTION device_registration_locations_immutable();

-- A held row cannot be deleted by anything: not the owner's delete, not a device removal (the ON DELETE CASCADE), not an account erase.
CREATE OR REPLACE FUNCTION device_registration_locations_hold() RETURNS trigger AS $$
BEGIN
  IF OLD.legal_hold THEN
    RAISE EXCEPTION 'registration location is under legal hold' USING ERRCODE = 'LH001';
  END IF;
  RETURN OLD;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS device_registration_locations_hold ON device_registration_locations;
CREATE TRIGGER device_registration_locations_hold BEFORE DELETE ON device_registration_locations
  FOR EACH ROW EXECUTE FUNCTION device_registration_locations_hold();
