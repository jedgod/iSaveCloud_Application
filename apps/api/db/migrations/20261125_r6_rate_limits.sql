-- R6 shared rate-limit counters (all API replicas see the same counts). ADDITIVE ONLY.
-- Rehearse on a disposable PostgreSQL database first; do not run on production without approval.
-- Requires nothing else; independent of 20261123_r6_device_attestation.sql, but the R6 endpoints that use it fail closed (503) until it exists.
CREATE TABLE IF NOT EXISTS r6_rate_limits (
  key text NOT NULL,
  window_start timestamptz NOT NULL,
  count integer NOT NULL DEFAULT 0,
  PRIMARY KEY (key, window_start)
);
CREATE INDEX IF NOT EXISTS r6_rate_limits_window ON r6_rate_limits(window_start);
