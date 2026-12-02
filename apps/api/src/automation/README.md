# Admin workspace outbox worker

Run the event outbox worker separately from the HTTP API with `npm run admin-workspace:worker` from `apps/api`. It claims work with PostgreSQL `SKIP LOCKED` row leases. Each claim receives a unique fencing token; completion updates require that token and a live lease.

The worker acknowledges domain events because workflow matching and run creation are committed with each source event. This avoids creating duplicate runs during outbox retries. Workflow runs are placed on a separate queue. No action handlers are registered by default, so run execution fails closed with `ACTION_HANDLER_NOT_CONFIGURED` instead of reporting false success.

To add an action handler, construct the worker with an explicit `handlers` map. Each handler receives a stable idempotency key and must make external effects idempotent. The database fencing token prevents stale workers from committing run state, but cannot roll back an external effect already performed by a handler. Do not register device, account, or notification actions until their own authorization, audit, idempotency, and retry behavior is implemented and reviewed.

PostgreSQL concurrency tests require a dedicated disposable database supplied through `ADMIN_WORKSPACE_TEST_DATABASE_URL`. The test creates and drops an isolated schema; do not point it at a production database.
