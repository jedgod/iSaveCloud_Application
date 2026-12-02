# Admin workspace outbox worker

Run the event outbox worker separately from the HTTP API with `npm run admin-workspace:worker` from `apps/api`. It claims work with PostgreSQL `SKIP LOCKED` row leases. Each claim receives a unique fencing token; completion updates require that token and a live lease.

The worker acknowledges domain events because workflow matching and run creation are committed with each source event. This avoids creating duplicate runs during outbox retries. Workflow runs are placed on a separate queue. Handlers for `CREATE_SECURITY_CASE`, `CREATE_AUDIT_REPORT` and `REVOKE_SESSION` live in `admin-workspace-actions.js` and are registered by default; each is idempotent per run and action (recorded in `operations_audit`). `REVOKE_SESSION` needs a triggering event that targets a user and otherwise fails with `ACTION_NO_TARGET`. An action with no handler still fails closed with `ACTION_HANDLER_NOT_CONFIGURED`.

To add an action handler, construct the worker with an explicit `handlers` map. Each handler receives a stable idempotency key and must make external effects idempotent. The database fencing token prevents stale workers from committing run state, but cannot roll back an external effect already performed by a handler. Notification and backup-request actions are intentionally not offered: the platform has no per-user notification or backup-request mechanism to carry them. Add them only with their own authorization, audit and idempotency review.

PostgreSQL concurrency tests require a dedicated disposable database supplied through `ADMIN_WORKSPACE_TEST_DATABASE_URL`. The test creates and drops an isolated schema; do not point it at a production database.
