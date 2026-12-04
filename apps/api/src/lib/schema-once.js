'use strict';
/**
 * Run lazily-created schema setup at most once per process, off the request transaction.
 *
 * Several handlers used to run `CREATE TABLE IF NOT EXISTS` / `ALTER TABLE` on every request, inside the caller's
 * transaction. Concurrent first requests on a database where the objects do not exist yet collide inside
 * PostgreSQL (`pg_type_typname_nsp_index`), and every ALTER takes a heavy lock on the hot path.
 *
 * ensureOnce():
 *  - single-flight per name inside the process (concurrent callers share one promise);
 *  - executes on its own pooled connection (autocommitted, never inside a caller's transaction that might roll back);
 *  - serialised across processes with a session advisory lock, so two API instances cannot race either;
 *  - a failure is not cached, so the next request retries.
 */
const {pool} = require('../db');

const inflight = new Map();

function ensureOnce(name, setup, db = pool) {
  if (!inflight.has(name)) {
    const promise = (async () => {
      const client = await db.connect();
      try {
        await client.query('SELECT pg_advisory_lock(hashtext($1))', [`schema-init:${name}`]);
        try {
          await setup(client);
        } finally {
          await client.query('SELECT pg_advisory_unlock(hashtext($1))', [`schema-init:${name}`]).catch(() => {});
        }
      } finally {
        client.release();
      }
    })();
    inflight.set(name, promise);
    promise.catch(() => inflight.delete(name));
  }
  return inflight.get(name);
}

/** Test hook: forget completed setups (e.g. after dropping a database). */
function resetSchemaOnce() {
  inflight.clear();
}

module.exports = {ensureOnce, resetSchemaOnce};
