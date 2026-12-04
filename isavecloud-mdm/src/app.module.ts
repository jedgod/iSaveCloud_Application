import {Module} from '@nestjs/common';
import {ConfigModule} from '@nestjs/config';
import {APP_GUARD} from '@nestjs/core';
import {ThrottlerGuard, ThrottlerModule} from '@nestjs/throttler';
import {PrismaService} from './common/prisma.service';
import {MdmModule} from './mdm/mdm.module';
import {OpsModule} from './ops/ops.module';
import {PlatformAuthGuard} from './platform/platform-auth';

@Module({
  imports: [
    ConfigModule.forRoot({isGlobal: true}),
    // Per-IP ceiling for every endpoint. Device protocol traffic is bursty but small; user endpoints are interactive.
    ThrottlerModule.forRoot([{name: 'default', ttl: 60_000, limit: Number(process.env.MDM_RATE_LIMIT_PER_MINUTE ?? 300)}]),
    MdmModule,
    OpsModule,
  ],
  providers: [
    PrismaService,
    {provide: APP_GUARD, useClass: ThrottlerGuard},
    {provide: APP_GUARD, useClass: PlatformAuthGuard},
  ],
})
export class AppModule {}
