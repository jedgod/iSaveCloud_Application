import { Module } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { DeviceMoreActionsController } from './device-more-actions.controller';
import { DeviceMoreActionsService } from './device-more-actions.service';
import { DeviceLocationPanelController } from './device-location-panel.controller';
import { DeviceLocationPanelService } from './device-location-panel.service';

@Module({
  controllers: [DeviceMoreActionsController, DeviceLocationPanelController],
  providers: [PrismaService, DeviceMoreActionsService, DeviceLocationPanelService],
  exports: [DeviceMoreActionsService, DeviceLocationPanelService],
})
export class DevicesModule {}
