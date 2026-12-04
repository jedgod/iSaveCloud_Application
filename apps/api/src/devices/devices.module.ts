import { Module } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { DeviceMoreActionsController } from './device-more-actions.controller';
import { DeviceMoreActionsService } from './device-more-actions.service';
import { DeviceLocationPanelController } from './device-location-panel.controller';
import { DeviceLocationPanelService } from './device-location-panel.service';
import { TenantActionClient } from '../mdm/tenant-action-client';
import { DeviceLockController } from './device-lock.controller';
import { DeviceLockService } from './device-lock.service';

@Module({
  controllers: [DeviceMoreActionsController, DeviceLocationPanelController, DeviceLockController],
  providers: [PrismaService, DeviceMoreActionsService, DeviceLocationPanelService, DeviceLockService, TenantActionClient],
  exports: [DeviceMoreActionsService, DeviceLocationPanelService, TenantActionClient],
})
export class DevicesModule {}
