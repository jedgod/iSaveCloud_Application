// Request-local read views: filter before aggregation, ordering and pagination.
// Only these explicitly listed relations are scoped; settings and plan definitions
// remain global. Values are bound parameters, never interpolated country input.
const owners = {
  users: 'id', auth_sessions: '"userId"', devices: '"userId"',
  '"SecureFile"': '"userId"', '"SecureShare"': '"createdById"',
  '"FileActivityLog"': '"userId"', device_audit_logs: '"userId"',
  user_mfa_settings: 'user_id', subscriptions: 'user_id',
  operations_invoices: 'user_id', mobile_audit_events: 'user_id',
  ownership_document_audit: '"userId"',
};

async function geographyDatabase(database, scope) {
  if (!scope.active) return database;
  const accounts = await database.query(`SELECT id::text AS id,to_jsonb(u)->'registration_profile'->>'country' AS country FROM users u WHERE account_deleted_at IS NULL`);
  const ids = accounts.rows.filter(row => scope.matches(row.country)).map(row => row.id);
  return {
    query(text, params = []) {
      const bindings = [...params, ids];
      const member = `$${bindings.length}::text[]`;
      const views = [];
      let sql = text;
      for (const [table, owner] of [...Object.entries(owners), ['operations_audit', null]]) {
        const pattern = new RegExp(`\\b(FROM|JOIN)\\s+${table.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=\\s|$)`, 'gi');
        if (!pattern.test(sql)) continue;
        const name = `geo_read_${views.length}`;
        const predicate = owner ? `${owner}::text=ANY(${member})` : `(actor_id::text=ANY(${member}) OR target::text=ANY(${member}))`;
        views.push(`${name} AS (SELECT * FROM ${table} WHERE ${predicate})`);
        sql = sql.replace(pattern, `$1 ${name}`);
      }
      if (!views.length) return database.query(text, params);
      return database.query(`WITH ${views.join(',')} ${sql}`, bindings);
    },
  };
}

module.exports = {geographyDatabase};
