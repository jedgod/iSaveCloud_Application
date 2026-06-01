import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DevicesModule } from './devices/devices.module';
import { PrismaService } from './common/prisma.service';
@Module({ imports: [ConfigModule.forRoot({ isGlobal: true }), DevicesModule], providers: [PrismaService] })
export class AppModule {}
