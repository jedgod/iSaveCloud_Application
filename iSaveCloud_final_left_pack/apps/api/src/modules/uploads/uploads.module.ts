import { Module } from '@nestjs/common';
import { UploadsController } from './uploads.controller';
import { UploadsService } from './uploads.service';
import { S3StorageService } from '../storage/s3-storage.service';
import { AuditModule } from '../audit/audit.module';
import { PreviewModule } from '../preview/preview.module';

@Module({ imports: [AuditModule, PreviewModule], controllers: [UploadsController], providers: [UploadsService, S3StorageService] })
export class UploadsModule {}
