import { Module } from '@nestjs/common';
import { MetricsController } from './metrics.controller';
import { AuditService } from './audit.service';

@Module({ controllers: [MetricsController], providers: [AuditService], exports: [AuditService] })
export class ObservabilityModule {}
