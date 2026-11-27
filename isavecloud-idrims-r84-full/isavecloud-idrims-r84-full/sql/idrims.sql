BEGIN;
CREATE SCHEMA IF NOT EXISTS idrims;
CREATE TABLE IF NOT EXISTS idrims.models (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, manufacturer text NOT NULL, model text NOT NULL, category text NOT NULL CHECK(category IN ('android','iphone','tablet','laptop','desktop','unknown')), UNIQUE(manufacturer,model));
CREATE TABLE IF NOT EXISTS idrims.aliases (manufacturer text NOT NULL, identifier text NOT NULL, model_id bigint NOT NULL REFERENCES idrims.models(id), PRIMARY KEY(manufacturer,identifier));
CREATE TABLE IF NOT EXISTS idrims.images (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, model_id bigint NOT NULL REFERENCES idrims.models(id), color text NOT NULL DEFAULT '', asset_key text NOT NULL CHECK(asset_key ~ '^[a-zA-Z0-9_-]+\.(png|webp|jpg)$'), license text NOT NULL, source text NOT NULL, approved boolean NOT NULL DEFAULT false, UNIQUE(model_id,color));
COMMIT;
