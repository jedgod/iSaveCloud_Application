import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { INestApplication } from '@nestjs/common';

export function applySecurity(app: INestApplication) {
  const server = app.getHttpAdapter().getInstance();
  server.use(helmet());
  server.use(rateLimit({ windowMs: 60_000, max: 120, standardHeaders: true, legacyHeaders: false }));
}
