import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { FieldEncryptionService } from '../../common/crypto/field-encryption.service';
import { DeviceController } from './device.controller';
import { DeviceService } from './device.service';

@Module({
  imports: [JwtModule.register({})],
  controllers: [DeviceController],
  providers: [DeviceService, FieldEncryptionService],
})
export class DevicesModule {}