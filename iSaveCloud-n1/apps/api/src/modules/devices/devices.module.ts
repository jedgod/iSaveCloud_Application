import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { DevicesController } from './devices.controller';
import { DevicesService } from './devices.service';
import { FieldEncryptionService } from '../../common/crypto/field-encryption.service';
@Module({ imports: [JwtModule.register({})], controllers: [DevicesController], providers: [DevicesService, FieldEncryptionService] })
export class DevicesModule {}
