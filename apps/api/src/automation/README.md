# Admin workspace outbox worker

Run the event outbox worker separately from the HTTP API with `npm run admin-workspace:worker` from `apps/api`. It claims work with PostgreSQL `SKIP LOCKED` row leases. Each claim receives a unique fencing token; completion updates require that token and a live lease.

The worker acknowledges domain events because workflow matching and run creation are committed with each source event. This avoids creating duplicate runs during outbox retries. Workflow runs are placed on a separate queue. Handlers for `CREATE_SECURITY_CASE`, `CREATE_AUDIT_REPORT` and `REVOKE_SESSION` live in `admin-workspace-actions.js` and are registered by default; each is idempotent per run and action (recorded in `operations_audit`). `REVOKE_SESSION` needs a triggering event that targets a user and otherwise fails with `ACTION_NO_TARGET`. An action with no handler still fails closed with `ACTION_HANDLER_NOT_CONFIGURED`.

To add an action handler, construct the worker with an explicit `handlers` map. Each handler receives a stable idempotency key and must make external effects idempotent. The database fencing token prevents stale workers from committing run state, but cannot roll back an external effect already performed by a handler. Notification and backup-request actions are intentionally not offered: the platform has no per-user notification or backup-request mechanism to carry them. Add them only with their own authorization, audit and idempotency review.

PostgreSQL concurrency tests require a dedicated disposable database supplied through `ADMIN_WORKSPACE_TEST_DATABASE_URL`. The test creates and drops an isolated schema; do not point it at a production database.

## Personal automation engine (customer workflows)

Events, executions, steps, state changes and in-app notifications are PostgreSQL tables created by
`db/migrations/20261203_user_automations.sql`. Run the worker next to the API:

    npm run user-automation:worker

Flow: `POST /api/v1/automation-events` (service token) or an in-process publisher stores a validated, owner-checked,
de-duplicated event. A worker matches it to the owner's ACTIVE workflows (one execution per workflow per event), holds it for
approval when the owner chose "ask me first", then claims it with `FOR UPDATE SKIP LOCKED` and a lease. Every write is fenced by the
lease. A step completes only when its registered handler returns `{confirmed: true}`; an execution is EXECUTED only when every step did.
Every state change is appended to `user_automation_run_events`.

Registered handlers: `NOTIFY_OWNER`, `SEND_REMINDER` (in-app notification). All other actions fail with
`ACTION_HANDLER_NOT_CONFIGURED` until they are integrated through the existing device, backup and security services.
Event producers wired so far: schedules (engine) and backup completion or failure (`/backups/agent-status`).
Set `AUTOMATION_SERVICE_TOKEN` to let other services publish events; with no token the endpoint refuses every request.

### Device lock (REQUEST_DEVICE_LOCK)

Automation lock is **paused**. The previous worker called the R7 queue directly, which conflicts with the Tenant MDM Command Center single-authority design. The worker handler was removed, and R7 refuses lock dispatch. The `user_automation_grants` record remains useful for a future delegated MDM request, but it is not currently exchanged for a device command. Re-enable this action only after a signed, single-use delegation carries owner, device, run, and recent MFA approval into MDM and its result is reconciled from the MDM ledger. Historical integration tests do not certify this cutover.
