-- Additive migration. Apply using existing migration runner after review.
CREATE SCHEMA IF NOT EXISTS idpcs;
CREATE TABLE IF NOT EXISTS idpcs.policies (
 device_id text NOT NULL, ownership_epoch text NOT NULL,
 version bigint NOT NULL DEFAULT 1, settings jsonb NOT NULL,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(device_id, ownership_epoch), CHECK(jsonb_typeof(settings)='object')
);
