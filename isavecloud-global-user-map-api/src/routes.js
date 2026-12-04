import express from "express";
import { parseMapFilters, scopeWhere, dateRangeWhere, REGION_CODES } from "./filters.js";
import { safeSecretEqual } from "./auth.js";

const router = express.Router();
// This router is mounted by server.js at /api/v1/admin.
const mapBase = "/global-user-map";
const pageBase = "";

function filtersFrom(req, res) {
  try { return parseMapFilters(req.query); }
  catch (error) { res.status(400).json({ error: "invalid_filter", message: error.message }); return null; }
}
function metricParts(filters, alias = "g") {
  const parts = scopeWhere(filters, alias);
  if (filters.metric === "newRegistrations") {
    const range = dateRangeWhere(`${alias}.created_at`, filters.from, filters.to, parts.values.length);
    parts.sql += ` AND ${range.sql}`;
    parts.values.push(...range.values);
  } else if (filters.metric === "verified") {
    parts.sql += ` AND ${alias}.country_verified = TRUE`;
  }
  return parts;
}
function dateParams(from, to, offset = 0) {
  return { sql: `>= $${offset + 1}::date AND < ($${offset + 2}::date + interval '1 day')`, values: [from, to] };
}
function makeScopeParams(filters, alias = "g", extra = []) {
  const where = scopeWhere(filters, alias);
  return { sql: where.sql, values: [...where.values, ...extra] };
}

async function summary(db, filters) {
  const scope = scopeWhere(filters);
  const total = await db.query(`SELECT COUNT(*)::int AS users, COUNT(DISTINCT country_code)::int AS countries, COUNT(*) FILTER (WHERE country_verified)::int AS verified FROM admin_user_geo g WHERE ${scope.sql}`, scope.values);
  const range = dateRangeWhere("g.created_at", filters.from, filters.to, scope.values.length);
  const added = await db.query(`SELECT COUNT(*)::int AS count FROM admin_user_geo g WHERE ${scope.sql} AND ${range.sql}`, [...scope.values, ...range.values]);
  const row = total.rows[0] || {};
  const users = Number(row.users || 0);
  return { registeredUsers: users, countriesReached: Number(row.countries || 0), newRegistrations: Number(added.rows[0]?.count || 0), verifiedRate: users ? Math.round(Number(row.verified || 0) * 1000 / users) / 10 : 0, from: filters.from, to: filters.to };
}
async function regions(db, filters) {
  const where = metricParts(filters);
  const result = await db.query(`SELECT region_code AS "regionCode", COUNT(*)::int AS "userCount" FROM admin_user_geo g WHERE ${where.sql} GROUP BY region_code ORDER BY "userCount" DESC`, where.values);
  return result.rows.map((r) => ({ ...r, userCount: Number(r.userCount) }));
}
async function countries(db, filters) {
  const where = metricParts(filters);
  const result = await db.query(`SELECT country_code AS "countryCode", country_name AS "countryName", region_code AS "regionCode", COUNT(*)::int AS "userCount", COUNT(*) FILTER (WHERE country_verified)::int AS verified, COUNT(*) FILTER (WHERE created_at >= $${where.values.length + 1}::date AND created_at < ($${where.values.length + 2}::date + interval '1 day'))::int AS "newInPeriod" FROM admin_user_geo g WHERE ${where.sql} GROUP BY country_code, country_name, region_code ORDER BY "userCount" DESC LIMIT 250`, [...where.values, filters.from, filters.to]);
  const total = result.rows.reduce((n, row) => n + Number(row.userCount), 0);
  return result.rows.map((r) => ({ countryCode: r.countryCode, countryName: r.countryName, regionCode: r.regionCode, userCount: Number(r.userCount), sharePercent: total ? Math.round(Number(r.userCount) * 1000 / total) / 10 : 0, newInPeriod: Number(r.newInPeriod), verifiedRate: Number(r.userCount) ? Math.round(Number(r.verified) * 1000 / Number(r.userCount)) / 10 : 0 }));
}
async function trends(db, filters, granularity = "day") {
  if (!["day", "week", "month"].includes(granularity)) throw new Error("granularity must be day, week, or month");
  const where = scopeWhere(filters);
  const range = dateRangeWhere("g.created_at", filters.from, filters.to, where.values.length);
  const result = await db.query(`SELECT date_trunc($${where.values.length + 3}, g.created_at)::date::text AS date, COUNT(*)::int AS registrations FROM admin_user_geo g WHERE ${where.sql} AND ${range.sql} GROUP BY 1 ORDER BY 1`, [...where.values, ...range.values, granularity]);
  return result.rows.map((r) => ({ date: r.date, registrations: Number(r.registrations) }));
}
async function coverage(db) {
  const result = await db.query(`SELECT c.region_code AS "regionCode", COUNT(g.user_id)::int AS users, c.staffed, c.staffed_hours_weekly AS "staffedHoursWeekly", CASE WHEN c.staffed THEN 'covered' ELSE 'review' END AS status FROM admin_region_support_coverage c LEFT JOIN admin_user_geo g ON g.region_code=c.region_code AND g.deleted_at IS NULL GROUP BY c.region_code, c.staffed, c.staffed_hours_weekly ORDER BY users DESC`);
  return result.rows.map((r) => ({ ...r, users: Number(r.users), staffedHoursWeekly: Number(r.staffedHoursWeekly) }));
}
async function insights(db, filters) {
  const scoped = scopeWhere(filters);
  const current = dateRangeWhere("g.created_at", filters.from, filters.to, scoped.values.length);
  const length = Math.max(1, Math.floor((Date.parse(`${filters.to}T00:00:00Z`) - Date.parse(`${filters.from}T00:00:00Z`)) / 86400000) + 1);
  const previousTo = new Date(Date.parse(`${filters.from}T00:00:00Z`) - 86400000).toISOString().slice(0, 10);
  const previousFrom = new Date(Date.parse(`${previousTo}T00:00:00Z`) - (length - 1) * 86400000).toISOString().slice(0, 10);
  const growth = await db.query(`SELECT g.region_code AS "regionCode", COUNT(*) FILTER (WHERE g.created_at >= $${scoped.values.length + 1}::date AND g.created_at < ($${scoped.values.length + 2}::date + interval '1 day'))::int AS current, COUNT(*) FILTER (WHERE g.created_at >= $${scoped.values.length + 3}::date AND g.created_at < ($${scoped.values.length + 4}::date + interval '1 day'))::int AS previous FROM admin_user_geo g WHERE ${scoped.sql} AND ((g.created_at >= $${scoped.values.length + 1}::date AND g.created_at < ($${scoped.values.length + 2}::date + interval '1 day')) OR (g.created_at >= $${scoped.values.length + 3}::date AND g.created_at < ($${scoped.values.length + 4}::date + interval '1 day'))) GROUP BY g.region_code ORDER BY current DESC`, [...scoped.values, filters.from, filters.to, previousFrom, previousTo]);
  const mfa = await db.query(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE mfa_enabled)::int AS enabled FROM admin_user_geo g WHERE ${scoped.sql}`, scoped.values);
  const cov = await coverage(db);
  const best = growth.rows.map((r) => ({ regionCode: r.regionCode, current: Number(r.current), previous: Number(r.previous), rate: Number(r.previous) ? Math.round((Number(r.current) - Number(r.previous)) * 1000 / Number(r.previous)) / 10 : null })).sort((a,b) => (b.rate ?? -1) - (a.rate ?? -1))[0];
  const mfaTotal = Number(mfa.rows[0]?.total || 0);
  const mfaRate = mfaTotal ? Math.round(Number(mfa.rows[0]?.enabled || 0) * 1000 / mfaTotal) / 10 : 0;
  const items = [];
  if (best?.current > 0) items.push({ type: "growth", priority: "info", title: `Registration growth in ${best.regionCode.replaceAll("_", " ")}`, detail: best.rate === null ? `${best.current} registrations in the selected period.` : `${best.rate}% change from the previous comparable period.`, action: "Review support coverage", regionCode: best.regionCode });
  const underserved = cov.filter((r) => !r.staffed && Number(r.users) > 0).sort((a,b) => Number(b.users)-Number(a.users))[0];
  if (underserved) items.push({ type: "coverage", priority: "warning", title: `Review support coverage for ${underserved.regionCode.replaceAll("_", " ")}`, detail: `${underserved.users} registered accounts; no staffed coverage is recorded.`, action: "Manage coverage", regionCode: underserved.regionCode });
  if (mfaRate < 95 && mfaTotal) items.push({ type: "security", priority: "warning", title: `MFA adoption is ${mfaRate}%`, detail: `${mfaTotal - Number(mfa.rows[0].enabled)} accounts are not marked MFA-enabled.`, action: "Review security posture" });
  return items;
}

router.get(`${mapBase}`, async (req, res, next) => {
  const filters = filtersFrom(req, res); if (!filters) return;
  try {
    const [summaryData, regionData, countryData, trendData, insightData, coverageData] = await Promise.all([
      summary(req.db, filters), regions(req.db, filters), countries(req.db, filters), trends(req.db, filters), insights(req.db, filters), coverage(req.db),
    ]);
    res.json({ data: { summary: summaryData, regions: regionData, countries: countryData, trends: trendData, insights: insightData, supportCoverage: coverageData }, meta: { filters } });
  } catch (error) { next(error); }
});
router.get(`${mapBase}/summary`, async (req,res,next) => { const f=filtersFrom(req,res); if(!f)return; try { res.json({data:await summary(req.db,f)}); } catch(e){next(e);} });
router.get(`${mapBase}/regions`, async (req,res,next) => { const f=filtersFrom(req,res); if(!f)return; try { res.json({data:await regions(req.db,f)}); } catch(e){next(e);} });
router.get(`${mapBase}/countries`, async (req,res,next) => { const f=filtersFrom(req,res); if(!f)return; try { res.json({data:await countries(req.db,f)}); } catch(e){next(e);} });
router.get(`${mapBase}/trends`, async (req,res,next) => { const f=filtersFrom(req,res); if(!f)return; try { res.json({data:await trends(req.db,f,String(req.query.granularity||"day"))}); } catch(e){res.status(400).json({error:"invalid_granularity",message:e.message});} });
router.get(`${mapBase}/insights`, async (req,res,next) => { const f=filtersFrom(req,res); if(!f)return; try { res.json({data:await insights(req.db,f)}); } catch(e){next(e);} });
router.get(`${mapBase}/support-coverage`, async (req,res,next) => { try { res.json({data:await coverage(req.db)}); } catch(e){next(e);} });

// Aggregated geographic summaries used by the linked Admin pages.
router.get(`${pageBase}/users/geo-summary`, async (req,res,next) => {
  const f=filtersFrom(req,res); if(!f)return; const w=scopeWhere(f);
  try { const [statuses,plans]=await Promise.all([
    req.db.query(`SELECT account_status AS status,COUNT(*)::int AS count FROM admin_user_geo g WHERE ${w.sql} GROUP BY account_status ORDER BY count DESC`,w.values),
    req.db.query(`SELECT plan_code AS "planCode",COUNT(*)::int AS count FROM admin_user_geo g WHERE ${w.sql} GROUP BY plan_code ORDER BY count DESC`,w.values),
  ]); res.json({data:{statuses:statuses.rows.map(r=>({...r,count:Number(r.count)})),plans:plans.rows.map(r=>({...r,count:Number(r.count)}))}}); } catch(e){next(e);}
});
router.get(`${pageBase}/security/geo-summary`, async (req,res,next) => {
  const f=filtersFrom(req,res); if(!f)return; const w=scopeWhere(f);
  try { const [accounts,events]=await Promise.all([
    req.db.query(`SELECT COUNT(*)::int AS accounts,COUNT(*) FILTER(WHERE g.mfa_enabled)::int AS mfa_enabled FROM admin_user_geo g WHERE ${w.sql}`,w.values),
    req.db.query(`SELECT e.event_type AS "eventType",e.severity,COUNT(*)::int AS count FROM admin_security_events e JOIN admin_user_geo g ON g.user_id=e.user_id WHERE ${w.sql} AND e.occurred_at >= $${w.values.length+1}::date AND e.occurred_at < ($${w.values.length+2}::date + interval '1 day') GROUP BY e.event_type,e.severity ORDER BY count DESC`,[...w.values,f.from,f.to]),
  ]); const a=accounts.rows[0]; res.json({data:{accounts:Number(a.accounts),mfaEnabled:Number(a.mfa_enabled),mfaRate:a.accounts?Math.round(a.mfa_enabled*1000/a.accounts)/10:0,events:events.rows.map(r=>({...r,count:Number(r.count)}))}}); } catch(e){next(e);}
});
router.get(`${pageBase}/devices/geo-summary`, async (req,res,next) => {
  const f=filtersFrom(req,res); if(!f)return; const w=scopeWhere(f);
  try { const q=await req.db.query(`SELECT d.platform,COUNT(*)::int AS sessions,COUNT(*) FILTER(WHERE d.active)::int AS active,COUNT(*) FILTER(WHERE d.active AND NOT d.trusted)::int AS untrusted FROM admin_device_sessions d JOIN admin_user_geo g ON g.user_id=d.user_id WHERE ${w.sql} GROUP BY d.platform ORDER BY sessions DESC`,w.values); const rows=q.rows.map(r=>({...r,sessions:Number(r.sessions),active:Number(r.active),untrusted:Number(r.untrusted)})); res.json({data:{platforms:rows,totalSessions:rows.reduce((a,r)=>a+r.sessions,0),activeSessions:rows.reduce((a,r)=>a+r.active,0),untrustedSessions:rows.reduce((a,r)=>a+r.untrusted,0)}}); } catch(e){next(e);}
});
router.get(`${pageBase}/storage/geo-summary`, async (req,res,next) => {
  const f=filtersFrom(req,res); if(!f)return; const w=scopeWhere(f);
  try { const q=await req.db.query(`WITH latest AS (SELECT DISTINCT ON (s.user_id) s.user_id,s.used_bytes,s.quota_bytes,s.captured_at FROM admin_storage_snapshots s ORDER BY s.user_id,s.captured_at DESC) SELECT COALESCE(SUM(l.used_bytes),0)::text AS used_bytes,COALESCE(SUM(l.quota_bytes),0)::text AS quota_bytes,COUNT(*)::int AS accounts FROM latest l JOIN admin_user_geo g ON g.user_id=l.user_id WHERE ${w.sql}`,[...w.values]); const r=q.rows[0]; res.json({data:{usedBytes:r.used_bytes,quotaBytes:r.quota_bytes,accounts:Number(r.accounts),regionCode:f.regionCode||null,countryCode:f.countryCode||null}}); } catch(e){next(e);}
});
router.get(`${pageBase}/files/geo-summary`, async (req,res,next) => {
  const f=filtersFrom(req,res); if(!f)return; const w=scopeWhere(f);
  try { const q=await req.db.query(`SELECT e.sharing_scope AS "sharingScope",e.scan_state AS "scanState",COUNT(*)::int AS events,COUNT(*) FILTER(WHERE e.sharing_scope='public')::int AS "publicShareEvents",COUNT(*) FILTER(WHERE e.scan_state IN ('quarantined','blocked'))::int AS "flaggedFiles" FROM admin_file_events e JOIN admin_user_geo g ON g.user_id=e.user_id WHERE ${w.sql} AND e.occurred_at >= $${w.values.length+1}::date AND e.occurred_at < ($${w.values.length+2}::date + interval '1 day') GROUP BY e.sharing_scope,e.scan_state ORDER BY events DESC`,[...w.values,f.from,f.to]); res.json({data:q.rows.map(r=>({...r,events:Number(r.events),publicShareEvents:Number(r.publicShareEvents),flaggedFiles:Number(r.flaggedFiles)})),meta:{from:f.from,to:f.to}}); } catch(e){next(e);}
});
router.get(`${pageBase}/billing/geo-summary`, async (req,res,next) => {
  const f=filtersFrom(req,res); if(!f)return; const w=scopeWhere(f);
  try { const q=await req.db.query(`WITH latest AS (SELECT DISTINCT ON (b.user_id) b.user_id,b.plan_code,b.subscription_status,b.mrr_cents,b.captured_at FROM admin_billing_snapshots b ORDER BY b.user_id,b.captured_at DESC) SELECT COALESCE(SUM(l.mrr_cents) FILTER(WHERE l.subscription_status='active'),0)::text AS active_mrr_cents,COUNT(*) FILTER(WHERE l.subscription_status='active')::int AS active_subscriptions,COUNT(*) FILTER(WHERE l.subscription_status='past_due')::int AS past_due FROM latest l JOIN admin_user_geo g ON g.user_id=l.user_id WHERE ${w.sql}`,[...w.values]); const r=q.rows[0]; res.json({data:{activeMrrCents:r.active_mrr_cents,activeSubscriptions:Number(r.active_subscriptions),pastDue:Number(r.past_due),regionCode:f.regionCode||null,countryCode:f.countryCode||null}}); } catch(e){next(e);}
});
router.get(`${pageBase}/support/geo-summary`, async (req,res,next) => {
  const f=filtersFrom(req,res); if(!f)return; const w=scopeWhere(f);
  try { const q=await req.db.query(`SELECT c.status,c.priority,COUNT(*)::int AS count FROM admin_support_cases c JOIN admin_user_geo g ON g.user_id=c.user_id WHERE ${w.sql} AND c.created_at >= $${w.values.length+1}::date AND c.created_at < ($${w.values.length+2}::date + interval '1 day') GROUP BY c.status,c.priority ORDER BY count DESC`,[...w.values,f.from,f.to]); res.json({data:q.rows.map(r=>({...r,count:Number(r.count)})),meta:{from:f.from,to:f.to}}); } catch(e){next(e);}
});
router.get(`${pageBase}/audit/geo-summary`, async (req,res,next) => {
  const f=filtersFrom(req,res); if(!f)return; const w=scopeWhere(f);
  try { const q=await req.db.query(`SELECT a.action,a.result,COUNT(*)::int AS count FROM admin_audit_events a JOIN admin_user_geo g ON g.user_id=a.actor_user_id WHERE ${w.sql} AND a.occurred_at >= $${w.values.length+1}::date AND a.occurred_at < ($${w.values.length+2}::date + interval '1 day') GROUP BY a.action,a.result ORDER BY count DESC`,[...w.values,f.from,f.to]); res.json({data:q.rows.map(r=>({...r,count:Number(r.count)})),meta:{from:f.from,to:f.to}}); } catch(e){next(e);}
});
router.get(`${pageBase}/integrations/health`, async (req,res,next) => {
  try { const [integrations,webhooks]=await Promise.all([
    req.db.query(`SELECT state,COUNT(*)::int AS count FROM admin_integrations GROUP BY state`),
    req.db.query(`SELECT delivery_state,COUNT(*)::int AS count FROM admin_webhook_events WHERE attempted_at >= now()-interval '24 hours' GROUP BY delivery_state`),
  ]); res.json({data:{integrations:integrations.rows.map(r=>({...r,count:Number(r.count)})),webhooks: webhooks.rows.map(r=>({...r,count:Number(r.count)}))}}); } catch(e){next(e);}
});
router.get(`${pageBase}/system/status`, async (req,res,next) => {
  try { const q=await req.db.query(`SELECT service_name AS "serviceName",state,checked_at AS "checkedAt",detail FROM admin_system_health ORDER BY service_name`); res.json({data:q.rows}); } catch(e){next(e);}
});

export function createInternalRouter(db, config) {
  const internal = express.Router();
  internal.put("/internal/v1/admin-map/users/:userId", async (req,res,next) => {
    if (!safeSecretEqual(req.headers["x-internal-geo-sync-secret"], config.syncSecret)) return res.status(401).json({error:"unauthorized"});
    const { userId } = req.params;
    const body = req.body || {};
    const countryCode = String(body.countryCode || "").toUpperCase();
    const regionCode = String(body.regionCode || "").toUpperCase();
    const countryName = String(body.countryName || "").trim();
    const status = String(body.accountStatus || "active").toLowerCase();
    const plan = String(body.planCode || "free").toLowerCase();
    const createdAt = body.createdAt ? new Date(body.createdAt) : null;
    if (!userId || userId.length > 128 || !/^[A-Z]{2}$/.test(countryCode) || !countryName || countryName.length > 100 || !REGION_CODES.has(regionCode) || !["active","invited","suspended","closed"].includes(status) || !/^[a-z0-9_-]{1,32}$/.test(plan) || !createdAt || Number.isNaN(createdAt.getTime())) return res.status(400).json({error:"invalid_payload",message:"Provide a valid user ID, country/region, status, plan, and creation date"});
    try {
      await db.query(`INSERT INTO admin_user_geo(user_id,country_code,country_name,region_code,account_status,plan_code,country_verified,mfa_enabled,created_at,updated_at,deleted_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,now(),NULL) ON CONFLICT(user_id) DO UPDATE SET country_code=EXCLUDED.country_code,country_name=EXCLUDED.country_name,region_code=EXCLUDED.region_code,account_status=EXCLUDED.account_status,plan_code=EXCLUDED.plan_code,country_verified=EXCLUDED.country_verified,mfa_enabled=EXCLUDED.mfa_enabled,created_at=EXCLUDED.created_at,updated_at=now(),deleted_at=NULL`, [userId,countryCode,countryName,regionCode,status,plan,body.countryVerified===true,body.mfaEnabled===true,createdAt.toISOString()]);
      res.status(204).end();
    } catch(error) { next(error); }
  });
  internal.delete("/internal/v1/admin-map/users/:userId", async (req,res,next) => {
    if (!safeSecretEqual(req.headers["x-internal-geo-sync-secret"], config.syncSecret)) return res.status(401).json({error:"unauthorized"});
    try { await db.query(`UPDATE admin_user_geo SET deleted_at=now(),updated_at=now() WHERE user_id=$1`, [req.params.userId]); res.status(204).end(); } catch(error){next(error);}
  });
  return internal;
}

export default router;
