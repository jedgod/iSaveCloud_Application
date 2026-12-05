-- One-time superuser step for the disposable remote-lock test environment. Run as postgres, with REMOTE_TEST_DB_PASSWORD set from
-- apps/api/.env.remote-test (see scripts/remote-test/README.md). The password is read from the environment and never written here.
--
-- Creates:  role isavecloud_remote_test (login only: not superuser, cannot create databases or roles), and database
--           isavecloud_remote_test owned by it, which only that role may connect to.
-- Changes:  database isavecloud's CONNECT/TEMPORARY privilege is taken from PUBLIC and kept for its owner isavecloud (the API and the
--           MDM service connect as isavecloud; superusers are unaffected). No table, row or schema in isavecloud is touched.
--           Reverse with:  GRANT CONNECT, TEMPORARY ON DATABASE isavecloud TO PUBLIC;
-- Remove the whole environment with:  DROP DATABASE isavecloud_remote_test WITH (FORCE); DROP ROLE isavecloud_remote_test;
\set ON_ERROR_STOP on
\getenv remote_pw REMOTE_TEST_DB_PASSWORD
\if :{?remote_pw}
\else
  \echo 'REMOTE_TEST_DB_PASSWORD is not set: nothing was changed.'
  \quit
\endif

CREATE ROLE isavecloud_remote_test LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS PASSWORD :'remote_pw';
CREATE DATABASE isavecloud_remote_test OWNER isavecloud_remote_test;
REVOKE ALL ON DATABASE isavecloud_remote_test FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE isavecloud_remote_test TO isavecloud_remote_test;

REVOKE CONNECT, TEMPORARY ON DATABASE isavecloud FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE isavecloud TO isavecloud;

SELECT datname, datacl::text FROM pg_database WHERE datname IN ('isavecloud', 'isavecloud_remote_test') ORDER BY 1;
