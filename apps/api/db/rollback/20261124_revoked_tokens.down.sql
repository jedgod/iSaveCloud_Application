-- Rollback of 20261124_revoked_tokens.sql. Revoked access tokens become valid again until they expire naturally.
DROP TABLE IF EXISTS revoked_tokens;
