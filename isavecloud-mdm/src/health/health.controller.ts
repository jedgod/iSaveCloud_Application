import {Controller, Get, ServiceUnavailableException} from '@nestjs/common';
import {PrismaService} from '../common/prisma.service';
import {ExpiryMonitorService} from '../mdm/ops/expiry-monitor.service';
import {DeviceProtocol} from '../platform/platform-auth';

@Controller('mdm/health')
export class HealthController {
  constructor(private readonly prisma: PrismaService, private readonly expiry: ExpiryMonitorService) {}

  /** Liveness plus the two facts an operator needs first: the database answers, and the dead-letter backlog. No tenant data. */
  @DeviceProtocol()
  @Get()
  async health() {
    try {
      const [{count}] = await this.prisma.$queryRaw<{count: bigint}[]>`SELECT count(*) AS count FROM mdm._migrations`;
      const dead = await this.prisma.asSystem(tx => tx.mdmOutbox.count({where: {status: 'DEAD'}}));
      // `credentials` lists provider credential expiry (APNs certificate, identity CA) by name and date only; alert on `credentialsOk: false`.
      const credentials = this.expiry.snapshot();
      return {ok: true, service: 'isavecloud-mdm', migrations: Number(count), deadOutbox: dead, credentialsOk: credentials.ok, credentials: credentials.credentials, credentialsCheckedAt: credentials.checkedAt};
    } catch {
      throw new ServiceUnavailableException({ok: false});
    }
  }
}
