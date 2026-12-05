# Disposable remote-lock test environment

A second API (port 4112) on its own database, `isavecloud_remote_test`, with its own role. It is used to test the web-initiated remote lock (R7 → FCM → agent → `lockNow()` → signed evidence) end to end without touching the development database `isavecloud`. Push wake-ups use the same Firebase project as development (`isavecloud-652b4`).

Run everything from `apps/api`.

1. `node scripts/remote-test/prepare-env.cjs` writes `.env.remote-test` (git-ignored). It holds a new database password and a new JWT secret, plus an allow-list copied from `.env` (Firebase service account path, R6 Android agent settings). It contains no development database URL, MDM URL, billing, email or backup setting.
2. One superuser step, done by a person (the app role cannot create roles). It creates the role and the database, and takes CONNECT on `isavecloud` away from PUBLIC (its owner keeps it). Run it in PowerShell:

   ```powershell
   $env:REMOTE_TEST_DB_PASSWORD = ((Select-String -Path .env.remote-test -Pattern '^REMOTE_TEST_DB_PASSWORD=').Line -replace '^REMOTE_TEST_DB_PASSWORD=','')
   & "C:\Program Files\PostgreSQL\18\bin\psql.exe" -h localhost -U postgres -d postgres -f scripts\remote-test\admin-setup.sql
   Remove-Item Env:REMOTE_TEST_DB_PASSWORD
   ```

3. `node scripts/remote-test/build-db.cjs` builds the schema as the remote role: first the baseline, then 20261207, 20261208, 20261209 and 20261210, each one reported. It refuses a database that already has tables.
4. `node scripts/remote-test/verify-isolation.cjs` must print "All isolation checks passed" before any test.
5. `node scripts/remote-test/start-api.cjs` starts the API on port 4112. It loads `.env.remote-test` only, and no module can load another `.env` file. Run step 4 again while it is running: it then also checks the API's own database sessions.

Remove the environment (as postgres): `DROP DATABASE isavecloud_remote_test WITH (FORCE); DROP ROLE isavecloud_remote_test;`. To give PUBLIC back CONNECT on `isavecloud`: `GRANT CONNECT, TEMPORARY ON DATABASE isavecloud TO PUBLIC;`.

## A phone on the LAN cannot connect (Windows)

Windows Firewall matches allow rules by the program's path. If `node` is an nvm link (for example `C:
vm4w
odejs
ode.exe`) and the allow rules name the real install (`%LOCALAPPDATA%
vm22.18.0
ode.exe`), connections from other devices are dropped without an answer. Start the API with the real path instead, for example:

    "%LOCALAPPDATA%
vm22.18.0
ode.exe" scripts/remote-test/start-api.cjs

`REMOTE_TEST_OWNER=<name>` gives `owner.cjs` a second test owner with its own state file (a free-plan owner can hold one device).

