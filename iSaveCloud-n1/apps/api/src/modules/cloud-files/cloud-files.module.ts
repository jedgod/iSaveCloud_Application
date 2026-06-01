import { Module } from '@nestjs/common';
import { CloudFilesController } from './cloud-files.controller';
import { CloudFilesService } from './cloud-files.service';
@Module({ controllers: [CloudFilesController], providers: [CloudFilesService] })
export class CloudFilesModule {}
