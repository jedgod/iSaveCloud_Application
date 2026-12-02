import {Module} from '@nestjs/common';
import {AuditService} from '../common/audit.service';
import {SecretCipher} from '../common/crypto/secret-cipher';
import {OutboxService} from '../common/outbox.service';
import {PrismaService} from '../common/prisma.service';
import {DefaultSecretProvider, SECRET_PROVIDER} from '../common/secrets/secret-provider';
import {EntitlementsService} from '../entitlements/entitlements.service';
import {HealthController} from '../health/health.controller';
import {HttpPlatformBridge, PLATFORM_BRIDGE} from '../platform/platform-bridge.client';
import {AMAPI_FACTORY, GoogleAmapiFactory} from './android/amapi.port';
import {AndroidMdmController} from './android/android-mdm.controller';
import {AndroidEventLeaseService} from './android/android-event-lease.service';
import {AndroidEventRecoveryService} from './android/android-event-recovery.service';
import {AndroidMdmService} from './android/android-mdm.service';
import {GooglePushVerifier, PUBSUB_VERIFIER} from './android/pubsub-auth';
import {APNS_TRANSPORT, Http2ApnsTransport} from './apple/apns.client';
import {AppleMdmService} from './apple/apple-mdm.service';
import {AppleProtocolController, EnrollmentController} from './apple/apple-protocol.controller';
import {CommandLifecycleService} from './commands/command-lifecycle.service';
import {CommandsController} from './commands/commands.controller';
import {MdmCommandsService} from './commands/commands.service';
import {BullDispatchQueue, DISPATCH_QUEUE, InlineDispatchQueue} from './commands/dispatch-queue';
import {DispatcherService} from './commands/dispatcher.service';
import {DevicesController} from './devices/devices.controller';
import {MembersController} from './members/members.controller';
import {ExpiryMonitorService} from './ops/expiry-monitor.service';
import {WorkersService} from './workers/workers.service';

@Module({
  controllers: [AppleProtocolController, EnrollmentController, AndroidMdmController, CommandsController, DevicesController, MembersController, HealthController],
  providers: [
    PrismaService, AuditService, OutboxService, SecretCipher, EntitlementsService, CommandLifecycleService, AppleMdmService, AndroidEventLeaseService, AndroidEventRecoveryService, AndroidMdmService, MdmCommandsService, DispatcherService, WorkersService, ExpiryMonitorService,
    GoogleAmapiFactory, BullDispatchQueue, InlineDispatchQueue,
    {provide: SECRET_PROVIDER, useClass: DefaultSecretProvider},
    {provide: AMAPI_FACTORY, inject: [GoogleAmapiFactory], useFactory: (factory: GoogleAmapiFactory) => factory.create},
    {provide: APNS_TRANSPORT, useClass: Http2ApnsTransport},
    {provide: PLATFORM_BRIDGE, useClass: HttpPlatformBridge},
    {provide: PUBSUB_VERIFIER, useClass: GooglePushVerifier},
    // Redis-backed BullMQ when REDIS_URL is set; in-process otherwise (development).
    {provide: DISPATCH_QUEUE, inject: [BullDispatchQueue, InlineDispatchQueue], useFactory: (bull: BullDispatchQueue, inline: InlineDispatchQueue) => (process.env.REDIS_URL ? bull : inline)},
  ],
  exports: [PrismaService, EntitlementsService, MdmCommandsService, AuditService],
})
export class MdmModule {}
