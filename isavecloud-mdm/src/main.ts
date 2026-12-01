import 'reflect-metadata';
import {ValidationPipe} from '@nestjs/common';
import {NestFactory} from '@nestjs/core';
import type {NestExpressApplication} from '@nestjs/platform-express';
import {json, raw} from 'express';
import helmet from 'helmet';
import {AppModule} from './app.module';
import {assertProductionConfig} from './config/production-config';
import {MAX_PLIST_BYTES} from './mdm/apple/plist';

/** The one place request handling is configured. Production and the HTTP tests both use it, so tests exercise the real parsers, headers and limits. */
export function configureApp(app: NestExpressApplication): NestExpressApplication {
  app.set('trust proxy', process.env.TRUST_PROXY ?? 1); // behind the TLS-terminating proxy; the real client IP is what the rate limiter keys on
  app.use(helmet());
  app.enableCors({origin: process.env.APP_BASE_URL, credentials: true});
  // Apple's protocol bodies are property lists read as raw bytes (the signature covers the exact bytes); everything else is small JSON.
  app.use('/api/mdm/apple/checkin', raw({type: () => true, limit: MAX_PLIST_BYTES}));
  app.use('/api/mdm/apple/connect', raw({type: () => true, limit: MAX_PLIST_BYTES}));
  app.use(json({limit: '100kb'}));
  app.useGlobalPipes(new ValidationPipe({whitelist: true, transform: true}));
  app.setGlobalPrefix('api');
  return app;
}

export async function createApp(): Promise<NestExpressApplication> {
  assertProductionConfig();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {bodyParser: false});
  return configureApp(app);
}

async function bootstrap() {
  const app = await createApp();
  await app.listen(Number(process.env.PORT ?? 3600));
}

if (require.main === module) void bootstrap();
