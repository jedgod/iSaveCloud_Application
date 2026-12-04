import {Injectable, OnModuleInit} from '@nestjs/common';
import {collectDefaultMetrics, Counter, Histogram, Registry} from 'prom-client';

/**
 * Prometheus metrics. Labels are deliberately low-cardinality and carry no identifiers: never add a user id, device id, serial,
 * UDID, push token, email address or command UUID as a label (it would leak sensitive data and explode the series count).
 */
@Injectable()
export class MetricsService implements OnModuleInit {
  readonly registry = new Registry();

  readonly httpRequests = new Counter({
    name: 'isavecloud_mdm_http_requests_total',
    help: 'Total HTTP requests handled by the MDM service',
    labelNames: ['method', 'route', 'status_code'],
    registers: [this.registry],
  });

  readonly httpDuration = new Histogram({
    name: 'isavecloud_mdm_http_request_duration_seconds',
    help: 'HTTP request duration in seconds',
    labelNames: ['method', 'route', 'status_code'],
    buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
    registers: [this.registry],
  });

  readonly commandResults = new Counter({
    name: 'isavecloud_mdm_command_results_total',
    help: 'MDM commands that reached a terminal state, by platform and outcome',
    labelNames: ['platform', 'command', 'outcome'],
    registers: [this.registry],
  });

  readonly providerErrors = new Counter({
    name: 'isavecloud_mdm_provider_errors_total',
    help: 'Apple and Google provider errors',
    labelNames: ['provider', 'error_type'],
    registers: [this.registry],
  });

  readonly queueFailures = new Counter({
    name: 'isavecloud_mdm_queue_failures_total',
    help: 'Background job failures',
    labelNames: ['queue', 'reason'],
    registers: [this.registry],
  });

  private defaultsStarted = false;

  onModuleInit(): void {
    // Guard against double registration (tests construct the service directly and then call this).
    if (this.defaultsStarted) return;
    this.defaultsStarted = true;
    collectDefaultMetrics({register: this.registry, prefix: 'isavecloud_mdm_'});
  }

  async render(): Promise<string> {
    return this.registry.metrics();
  }

  get contentType(): string {
    return this.registry.contentType;
  }
}
