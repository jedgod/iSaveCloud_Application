# v8.3 phase 2 rollback scripts (NOT migrations)

These live outside `db/migrations` on purpose: the migration runner applies everything in that folder, and these must never run by accident. Apply them manually, newest first, **only after the API/web/mobile code that uses the objects has been rolled back or tolerates their absence** (the API degrades to the previous behaviour when they are missing; see the rehearsal test).

```
psql "$ADMIN_URL" --single-transaction -v ON_ERROR_STOP=1 -f 20261124_revoked_tokens.down.sql
psql ...                                                   -f 20261123_admin_bootstrap.down.sql
psql ...                                                   -f 20261122_device_proof_of_possession.down.sql
psql ...                                                   -f 20261121_session_device_binding.down.sql
```
Each script is one atomic transaction when run as above and refuses (raises) rather than silently destroying data:
| Script | Destroys | Refuses unless |
|---|---|---|
| 20261124 | the token deny-list (revoked tokens become valid again until they expire, at most one token lifetime) | never refuses; read the note below |
| 20261123 | bootstrap requests, approvals and the completion record (an audit trail) | no completed bootstrap exists, or `SET LOCAL isavecloud.allow_destroy_bootstrap_audit = 'on'` |
| 20261122 | enrolled device keys, challenges, `binding_strength` and `client_kind` | no ACTIVE key exists, or `SET LOCAL isavecloud.allow_key_downgrade = 'on'` |
| 20261121 | `auth_sessions.device_id` | never refuses |

**Security meaning of rolling back:** dropping device keys returns sensitive recovery actions to step-up only (a stolen unlocked session is no longer stopped by a missing device signature); dropping `revoked_tokens` revives individually revoked access tokens for the rest of their lifetime (15 min by default); dropping the bootstrap tables removes the record that bootstrap was completed (the Super Admin role itself is NOT revoked by rollback). Prefer rolling the application back and leaving the additive tables in place; they are harmless when unused.
Take a backup first. Rolling forward again is just re-applying the original migrations (all are idempotent).
