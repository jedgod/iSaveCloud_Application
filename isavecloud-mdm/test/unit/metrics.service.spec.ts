import {HttpException} from '@nestjs/common';
import {MetricsController} from '../../src/ops/metrics.controller';
import {MetricsMiddleware} from '../../src/ops/metrics.middleware';
import {MetricsService} from '../../src/ops/metrics.service';

describe('MetricsService', () => {
  let service: MetricsService;

  beforeEach(() => {
    service = new MetricsService();
    service.onModuleInit();
  });

  it('exposes an isolated Prometheus registry', async () => {
    const output = await service.render();
    expect(output).toContain('isavecloud_mdm_process_cpu_user_seconds_total');
    // A fresh service starts its own registry, so a second one in the same process does not collide.
    expect(() => new MetricsService().onModuleInit()).not.toThrow();
  });

  it('does not register default metrics twice', async () => {
    service.onModuleInit();
    expect(() => service.onModuleInit()).not.toThrow();
  });

  it('records HTTP request counters and durations', async () => {
    service.httpRequests.inc({method: 'GET', route: '/api/mdm/health', status_code: '200'});
    service.httpDuration.observe({method: 'GET', route: '/api/mdm/health', status_code: '200'}, 0.02);
    const output = await service.render();
    expect(output).toContain('isavecloud_mdm_http_requests_total{method="GET",route="/api/mdm/health",status_code="200"} 1');
    expect(output).toContain('isavecloud_mdm_http_request_duration_seconds_bucket');
  });

  it('records command outcomes by platform and command only', async () => {
    service.commandResults.inc({platform: 'ANDROID', command: 'DeviceLock', outcome: 'ACKNOWLEDGED'});
    const output = await service.render();
    expect(output).toContain('isavecloud_mdm_command_results_total{platform="ANDROID",command="DeviceLock",outcome="ACKNOWLEDGED"} 1');
  });

  it('records provider failures by safe category', async () => {
    service.providerErrors.inc({provider: 'APPLE', error_type: 'APNS_REJECTED'});
    expect(await service.render()).toContain('isavecloud_mdm_provider_errors_total{provider="APPLE",error_type="APNS_REJECTED"} 1');
  });

  it('never defines an identifier-bearing label', () => {
    const forbidden = /user|device_?id|serial|udid|token|email|uuid|tenant/i;
    for (const metric of [service.httpRequests, service.httpDuration, service.commandResults, service.providerErrors, service.queueFailures]) {
      const names = (metric as unknown as {labelNames: string[]}).labelNames;
      for (const name of names) expect(name).not.toMatch(forbidden);
    }
  });
});

describe('MetricsMiddleware', () => {
  it('labels by the matched route pattern, never the raw URL', async () => {
    const service = new MetricsService();
    const middleware = new MetricsMiddleware(service);
    let finish: () => void = () => undefined;
    const res = {statusCode: 404, once: (_event: string, handler: () => void) => { finish = handler; }};
    const req = {method: 'GET', url: '/api/mdm/devices/5b1c-secret-device-id', route: {path: '/:id'}};
    middleware.use(req as never, res as never, () => undefined);
    finish();
    const output = await service.render();
    expect(output).toContain('route="/:id"');
    expect(output).not.toContain('secret-device-id');
  });

  it('uses "unmatched" when no route matched', async () => {
    const service = new MetricsService();
    const middleware = new MetricsMiddleware(service);
    let finish: () => void = () => undefined;
    const res = {statusCode: 404, once: (_event: string, handler: () => void) => { finish = handler; }};
    middleware.use({method: 'GET', url: '/nope'} as never, res as never, () => undefined);
    finish();
    expect(await service.render()).toContain('route="unmatched"');
  });
});

describe('MetricsController authentication', () => {
  const original = process.env.MDM_METRICS_TOKEN;
  afterEach(() => { process.env.MDM_METRICS_TOKEN = original; if (original === undefined) delete process.env.MDM_METRICS_TOKEN; });

  const call = async (authorization: string | undefined) => {
    const service = new MetricsService();
    service.onModuleInit();
    const controller = new MetricsController(service);
    const sent: {status?: number; body?: string; type?: string} = {};
    const res = {setHeader: (_k: string, v: string) => { sent.type = v; }, status: (s: number) => ({send: (b: string) => { sent.status = s; sent.body = b; }})};
    const req = {header: (name: string) => (name.toLowerCase() === 'authorization' ? authorization : undefined)};
    await controller.getMetrics(req as never, res as never);
    return sent;
  };

  it('serves metrics only with the exact bearer token', async () => {
    process.env.MDM_METRICS_TOKEN = 't'.repeat(40);
    const ok = await call(`Bearer ${'t'.repeat(40)}`);
    expect(ok.status).toBe(200);
    expect(ok.body).toContain('isavecloud_mdm_');
  });

  it('rejects a missing, wrong or different-length token with 401', async () => {
    process.env.MDM_METRICS_TOKEN = 't'.repeat(40);
    for (const header of [undefined, '', 'Bearer ', `Bearer ${'x'.repeat(40)}`, `Bearer ${'t'.repeat(39)}`, `Basic ${'t'.repeat(40)}`, 't'.repeat(40)]) {
      await expect(call(header)).rejects.toMatchObject({status: 401});
    }
  });

  it('answers 503 when no usable token is configured, even for a matching header', async () => {
    delete process.env.MDM_METRICS_TOKEN;
    await expect(call('Bearer anything')).rejects.toBeInstanceOf(HttpException);
    process.env.MDM_METRICS_TOKEN = 'short';
    await expect(call('Bearer short')).rejects.toMatchObject({status: 503});
  });
});
