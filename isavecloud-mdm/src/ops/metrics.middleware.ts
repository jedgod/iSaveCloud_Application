import {Injectable, NestMiddleware} from '@nestjs/common';
import type {NextFunction, Request, Response} from 'express';
import {MetricsService} from './metrics.service';

@Injectable()
export class MetricsMiddleware implements NestMiddleware {
  constructor(private readonly metrics: MetricsService) {}

  use(req: Request, res: Response, next: NextFunction): void {
    const started = process.hrtime.bigint();
    res.once('finish', () => {
      const elapsed = Number(process.hrtime.bigint() - started) / 1_000_000_000;
      // The matched route pattern (e.g. /:id), never the raw URL, so ids and tokens in paths cannot become label values.
      const route = (req.route?.path as string | undefined) ?? 'unmatched';
      const labels = {method: req.method, route: String(route).slice(0, 120), status_code: String(res.statusCode)};
      this.metrics.httpRequests.inc(labels);
      this.metrics.httpDuration.observe(labels, elapsed);
    });
    next();
  }
}
