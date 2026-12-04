BEGIN;
ALTER TABLE idrims.images ADD COLUMN IF NOT EXISTS license_reference text;
ALTER TABLE idrims.images ADD COLUMN IF NOT EXISTS content_hash text;
ALTER TABLE idrims.images ADD COLUMN IF NOT EXISTS approved_by text;
CREATE TABLE IF NOT EXISTS idrims.media (id uuid PRIMARY KEY, kind text NOT NULL CHECK(kind IN ('catalog','ownership')), device_id text, owner_id text, model_id bigint REFERENCES idrims.models(id), color text NOT NULL DEFAULT '', mime text NOT NULL CHECK(mime='image/webp'), bytes bytea NOT NULL CHECK(octet_length(bytes)<=5242880), sha256 text NOT NULL, source text, license text, license_reference text, created_by text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), CHECK((kind='catalog' AND model_id IS NOT NULL AND source IS NOT NULL AND license IS NOT NULL AND license_reference IS NOT NULL AND owner_id IS NULL AND device_id IS NULL) OR (kind='ownership' AND device_id IS NOT NULL AND owner_id IS NOT NULL AND model_id IS NULL)));
CREATE TABLE IF NOT EXISTS idrims.unrecognized (manufacturer text NOT NULL, identifier text NOT NULL, category text NOT NULL, first_seen timestamptz NOT NULL DEFAULT now(), last_seen timestamptz NOT NULL DEFAULT now(), hits bigint NOT NULL DEFAULT 1, PRIMARY KEY(manufacturer,identifier,category));
CREATE INDEX IF NOT EXISTS idrims_media_owner ON idrims.media(owner_id,device_id);
COMMIT;
