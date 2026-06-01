import { Module, MiddlewareConsumer, NestModule } from '@nestjs/common';
import { SecurityHeadersMiddleware } from './middleware/security-headers.middleware';
import { CsrfMiddleware } from './middleware/csrf.middleware';
import { RequestSanitizerMiddleware } from './middleware/request-sanitizer.middleware';
import { IpReputationService } from './services/ip-reputation.service';
import { BotDetectionService } from './services/bot-detection.service';
import { DeviceFingerprintService } from './services/device-fingerprint.service';
import { AdaptiveAuthService } from './services/adaptive-auth.service';
import { SessionAnomalyService } from './services/session-anomaly.service';
import { KmsEnvelopeService } from './services/kms-envelope.service';
import { KeyRotationService } from './services/key-rotation.service';

@Module({
  providers: [IpReputationService, BotDetectionService, DeviceFingerprintService, AdaptiveAuthService, SessionAnomalyService, KmsEnvelopeService, KeyRotationService],
  exports: [IpReputationService, BotDetectionService, DeviceFingerprintService, AdaptiveAuthService, SessionAnomalyService, KmsEnvelopeService, KeyRotationService],
})
export class SecurityModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(SecurityHeadersMiddleware, RequestSanitizerMiddleware, CsrfMiddleware).forRoutes('*');
  }
}
