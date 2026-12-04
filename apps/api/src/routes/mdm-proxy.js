'use strict';
const express = require('express');

/** Authenticated, allow-listed bridge for native clients. The MDM service verifies the same bearer token and owns tenant authorization. */
function createMdmProxy({authenticate}) {
  const router = express.Router();
  const allowed = [
    {method:'GET', re:/^\/devices$/},
    {method:'GET', re:/^\/devices\/[0-9a-f-]{36}$/i},
    {method:'POST', re:/^\/commands$/},
    {method:'GET', re:/^\/commands$/},
    {method:'GET', re:/^\/entitlements$/},
  ];
  router.use(authenticate);
  router.use(express.json({limit:'16kb'}));
  router.all('*', async (req,res) => {
    const path = `/${String(req.path).replace(/^\/+/, '')}`;
    if (!allowed.some(rule => rule.method === req.method && rule.re.test(path))) return res.status(404).json({code:'MDM_ROUTE_NOT_FOUND'});
    const base = String(process.env.MDM_SERVICE_URL || '').trim().replace(/\/$/, '');
    if (!base) return res.status(503).json({code:'MDM_NOT_CONFIGURED',message:'The tenant MDM service is not configured.'});
    const authorization = req.headers.authorization;
    if (!authorization?.startsWith('Bearer ')) return res.status(401).json({code:'AUTH_REQUIRED'});
    const query = new URLSearchParams(req.query).toString();
    const headers = {'content-type':'application/json',authorization};
    for (const key of ['idempotency-key','x-current-device-id','x-mdm-tenant']) if (req.headers[key]) headers[key] = String(req.headers[key]);
    try {
      const upstream = await fetch(`${base}/api/mdm${path}${query ? `?${query}` : ''}`, {method:req.method,headers,body:['GET','HEAD'].includes(req.method)?undefined:JSON.stringify(req.body ?? {}),signal:AbortSignal.timeout(15000)});
      const body = await upstream.text();
      res.status(upstream.status).type(upstream.headers.get('content-type') || 'application/json').send(body);
    } catch {
      res.status(502).json({code:'MDM_UNAVAILABLE',message:'The tenant MDM service is unavailable.'});
    }
  });
  return router;
}

module.exports = {createMdmProxy};
