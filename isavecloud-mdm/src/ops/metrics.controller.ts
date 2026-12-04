import {Controller, Get, HttpException, HttpStatus, Req, Res} from '@nestjs/common';
import type {Request, Response} from 'express';
import {timingSafeEqual} from 'node:crypto';
import {DeviceProtocol} from '../platform/platform-auth';
import {MetricsService} from './metrics.service';

/**
 * Prometheus scrape endpoint. It is marked @DeviceProtocol() only so the global platform-token guard lets the request through to
 * this controller's own check: a dedicated bearer token (MDM_METRICS_TOKEN, 32+ characters), compared in constant time.
 * Do not publish this route on a public address; scrape it over the private network.
 */
@DeviceProtocol()
@Controller('mdm/ops')
export class MetricsController {
  constructor(private readonly metrics: MetricsService) {}

  @Get('metrics')
  async getMetrics(@Req() req: Request, @Res() res: Response): Promise<void> {
    const expected = process.env.MDM_METRICS_TOKEN;
    if (!expected || expected.length < 32) throw new HttpException('Metrics endpoint is not configured', HttpStatus.SERVICE_UNAVAILABLE);

    const authorization = req.header('authorization') ?? '';
    const supplied = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    const expectedBuffer = Buffer.from(expected);
    const suppliedBuffer = Buffer.from(supplied);
    const valid = suppliedBuffer.length === expectedBuffer.length && timingSafeEqual(suppliedBuffer, expectedBuffer);
    if (!valid) throw new HttpException('Unauthorized', HttpStatus.UNAUTHORIZED);

    res.setHeader('Content-Type', this.metrics.contentType);
    res.status(200).send(await this.metrics.render());
  }
}
