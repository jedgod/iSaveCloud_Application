import { Module } from '@nestjs/common';
import { LocationLogsController } from './location-logs.controller';
import { LocationLogsService } from './location-logs.service';
@Module({ controllers: [LocationLogsController], providers: [LocationLogsService] })
export class LocationLogsModule {}
