-- REHEARSAL ONLY. Requires existing users/devices schema mapping before use.
BEGIN;
CREATE TABLE IF NOT EXISTS r6_attestation_challenges (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id text NOT NULL, device_id text NOT NULL,
 platform text NOT NULL CHECK (platform IN ('ios','android')), purpose text NOT NULL,
 nonce text NOT NULL UNIQUE, expires_at timestamptz NOT NULL, consumed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS r6_challenge_user_idx ON r6_attestation_challenges(user_id,device_id);
CREATE TABLE IF NOT EXISTS r6_device_credentials (
 device_id text PRIMARY KEY, user_id text NOT NULL, platform text NOT NULL,
 key_id text NOT NULL UNIQUE, public_key_pem text, app_attest_counter bigint NOT NULL DEFAULT 0,
 verified_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
 attestation_metadata jsonb NOT NULL DEFAULT '{}'::jsonb);
CREATE TABLE IF NOT EXISTS r6_request_nonces (
 device_id text NOT NULL, nonce text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(device_id,nonce));
CREATE INDEX IF NOT EXISTS r6_nonce_gc_idx ON r6_request_nonces(created_at);
COMMIT;
