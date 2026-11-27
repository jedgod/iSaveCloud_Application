const { PublicError, errorBoundary } = require('../src/middleware/error-boundary');
const { createRiskStepUp } = require('../src/security/risk-step-up');
const { byteLimitTransform, multerLimits } = require('../src/security/upload-limits');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { Writable } = require('node:stream');
test('unexpected errors do not leak internals', () => {
  let status, body;
  const res={headersSent:false,status(n){status=n;return this},set(){return this},json(x){body=x;return this}};
  errorBoundary({error(){}})(new Error('postgres://secret@internal-host'),{headers:{},id:'req-1'},res,()=>{});
  expect(status).toBe(500); expect(JSON.stringify(body)).not.toMatch(/secret|internal-host/);
});
test('unknown risk verdict fails closed', async () => {
  const mw=createRiskStepUp({assess:async()=>({verdict:'unknown'}),verifyStepUp:async()=>true,audit:async()=>{}})('delete-device');
  const err=await new Promise(resolve=>mw({auth:{userId:'u',sessionId:'s'},ip:'127.0.0.1'}, {}, resolve));
  expect(err).toBeInstanceOf(PublicError);expect(err.code).toBe('SERVICE_UNAVAILABLE');
});
test('stream limit rejects oversized payload', async () => {
  await expect(pipeline(Readable.from([Buffer.alloc(3),Buffer.alloc(4)]),byteLimitTransform(6),new Writable({write(_c,_e,cb){cb()}}))).rejects.toMatchObject({code:'PAYLOAD_TOO_LARGE'});
});
test('multipart limit matches declared policy',()=>expect(multerLimits('backupChunk').fileSize).toBe(8*1024*1024));
