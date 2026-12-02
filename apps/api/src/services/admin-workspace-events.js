const crypto = require('crypto');

function fieldValue(event, field) {
  const parts = String(field).split('.');
  if (parts.some(part => ['__proto__', 'prototype', 'constructor'].includes(part))) return undefined;
  const roots = {eventType: event.eventType, sourceModule: event.sourceModule, actorId: event.actorId, targetId: event.targetId, payload: event.payload};
  let value = roots[parts.shift()];
  for (const part of parts) {
    if (!value || typeof value !== 'object' || !Object.prototype.hasOwnProperty.call(value, part)) return undefined;
    value = value[part];
  }
  return value;
}

function matchesConditions(event, conditions = []) {
  return conditions.every(condition => {
    const actual = fieldValue(event, condition.field);
    if (actual === undefined) return false;
    if (condition.operator === 'equals') return JSON.stringify(actual) === JSON.stringify(condition.value);
    if (condition.operator === 'not_equals') return JSON.stringify(actual) !== JSON.stringify(condition.value);
    if (condition.operator === 'contains') return Array.isArray(actual) ? actual.some(item => JSON.stringify(item) === JSON.stringify(condition.value)) : typeof actual === 'string' && actual.includes(String(condition.value));
    if (condition.operator === 'in') return Array.isArray(condition.value) && condition.value.some(item => JSON.stringify(item) === JSON.stringify(actual));
    return false;
  });
}

/** Insert an administrative event and its outbox row in the caller's transaction. */
async function recordWorkspaceEvent(db, {eventType, sourceModule, actorId, targetId = null, payload = {}, correlationId = null}) {
  const id = crypto.randomUUID();
  await db.query(
    `INSERT INTO admin_workspace_events(id,event_type,source_module,actor_id,target_id,payload,correlation_id)
     VALUES($1,$2,$3,$4,$5,$6::jsonb,$7)`,
    [id, eventType, sourceModule, actorId || null, targetId || null, JSON.stringify(payload), correlationId],
  );
  await db.query('INSERT INTO admin_workspace_outbox(id,event_id) VALUES($1,$2)', [crypto.randomUUID(), id]);
  const matches = await db.query(
    'SELECT id,requires_approval,conditions FROM admin_workflows WHERE enabled=TRUE AND trigger_type=$1',
    [eventType],
  );
  for (const workflow of matches.rows) {
    const conditions = Array.isArray(workflow.conditions) ? workflow.conditions : [];
    if (!matchesConditions({eventType, sourceModule, actorId, targetId, payload}, conditions)) continue;
    const status = workflow.requires_approval ? 'PENDING_APPROVAL' : 'QUEUED';
    const runId = crypto.randomUUID();
    const inserted = await db.query(
      'INSERT INTO admin_workflow_runs(id,workflow_id,status,trigger_event_id,requested_by,idempotency_key) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(idempotency_key) DO NOTHING',
      [runId, workflow.id, status, id, actorId || 'system', `event:${id}:workflow:${workflow.id}`],
    );
    if (inserted.rowCount && status === 'QUEUED') {
      await db.query('INSERT INTO admin_workflow_queue(id,run_id) VALUES($1,$2) ON CONFLICT(run_id) DO NOTHING', [crypto.randomUUID(), runId]);
    }
  }
  return id;
}

module.exports = {recordWorkspaceEvent};
