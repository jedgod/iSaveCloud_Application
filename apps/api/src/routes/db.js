const { Router } = require('express');
const { initializeDatabase, pool } = require('../db');
const {requireAuth} = require('../middleware/auth');

const router = Router();

function requireDatabaseAdmin(req, res, next) {
  const role = String(req.user?.role || '').toUpperCase();
  if (!['SUPER_ADMIN', 'DATABASE_ADMIN'].includes(role)) {
    return res.status(403).json({
      error: 'Database administrator access is required.',
    });
  }
  next();
}

function quoteIdentifier(value) {
  return `"${String(value).replace(/"/g, '""')}"`;
}

async function getDatabaseSnapshot() {
  const [clock, metadata, tables] = await Promise.all([
    pool.query('SELECT NOW() AS now'),
    pool.query(`
      SELECT
        current_database() AS database,
        current_user AS user,
        inet_server_addr()::text AS host,
        inet_server_port() AS port,
        pg_size_pretty(pg_database_size(current_database())) AS size,
        version() AS version
    `),
    pool.query(`
      SELECT tablename
      FROM pg_tables
      WHERE schemaname = 'public'
      ORDER BY tablename
    `),
  ]);

  const tableCounts = [];

  for (const row of tables.rows) {
    const tableName = row.tablename;
    const countResult = await pool.query(
      `SELECT COUNT(*)::int AS count FROM ${quoteIdentifier(tableName)}`,
    );
    tableCounts.push({
      name: tableName,
      rows: countResult.rows[0]?.count ?? 0,
    });
  }

  const coreTables = [
    'users',
    'devices',
    'device_catalog',
    'device_commands',
    'device_locations',
    'device_security_events',
    'device_storage_events',
    'device_heartbeats',
    'client_telemetry_events',
  ];

  const existingNames = new Set(tableCounts.map(table => table.name));

  return {
    ok: true,
    now: clock.rows[0].now,
    connection: metadata.rows[0],
    totals: {
      tables: tableCounts.length,
      rows: tableCounts.reduce((sum, table) => sum + Number(table.rows || 0), 0),
      coreTablesReady: coreTables.filter(table => existingNames.has(table)).length,
      coreTablesExpected: coreTables.length,
    },
    coreTables: coreTables.map(table => ({
      name: table,
      ready: existingNames.has(table),
      rows: tableCounts.find(item => item.name === table)?.rows ?? 0,
    })),
    tables: tableCounts,
  };
}

router.get('/db-check', async (_req, res) => {
  try {
    const result = await pool.query('SELECT NOW() AS now');
    res.status(200).json({
      ok: true,
      now: result.rows[0].now,
    });
  } catch (error) {
    // Connection errors can include host, port and user names: log them, never return them to an unauthenticated caller.
    console.error('db-check failed:', error?.message || error);
    res.status(503).json({ ok: false });
  }
});

router.get('/database/status', requireAuth, requireDatabaseAdmin, async (_req, res) => {
  try {
    res.status(200).json(await getDatabaseSnapshot());
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error.message,
    });
  }
});

router.post('/database/initialize', requireAuth, requireDatabaseAdmin, async (_req, res) => {
  try {
    await initializeDatabase();
    res.status(200).json({
      initialized: true,
      ...(await getDatabaseSnapshot()),
    });
  } catch (error) {
    res.status(500).json({
      initialized: false,
      ok: false,
      error: error.message,
    });
  }
});

module.exports = router;
