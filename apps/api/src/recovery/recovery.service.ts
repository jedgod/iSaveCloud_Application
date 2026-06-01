import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { DeviceCommandService } from '../devices/device-command.service';
import { ReportMissingDto } from './dto/report-missing.dto';
import { AgentHeartbeatDto } from './dto/agent-heartbeat.dto';

@Injectable()
export class RecoveryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly commandService: DeviceCommandService,
  ) {}

  listCases(userId: string) {
    return this.prisma.recoveryCase.findMany({
      where: { userId },
      include: {
        device: true,
        evidence: { orderBy: { createdAt: 'desc' } },
        locations: { orderBy: { createdAt: 'desc' }, take: 25 },
      },
      orderBy: { openedAt: 'desc' },
    });
  }

  async getCase(userId: string, caseId: string) {
    const recoveryCase = await this.prisma.recoveryCase.findFirst({
      where: { id: caseId, userId },
      include: {
        device: true,
        evidence: { orderBy: { createdAt: 'desc' } },
        locations: { orderBy: { createdAt: 'asc' } },
      },
    });

    if (!recoveryCase) throw new NotFoundException('Recovery case not found');

    return recoveryCase;
  }

  async reportMissingOrStolen(userId: string, dto: ReportMissingDto) {
    const device = await this.prisma.device.findFirst({
      where: { id: dto.deviceId, userId },
    });

    if (!device) throw new NotFoundException('Device not found');

    const recoveryCase = await this.prisma.recoveryCase.create({
      data: {
        userId,
        deviceId: dto.deviceId,
        type: dto.type,
        policeCaseNo: dto.policeCaseNo,
        description: dto.description,
        lastKnownLocation: dto.lastKnownLocation ?? {},
      },
    });

    await this.prisma.recoveryEvidence.create({
      data: {
        recoveryCaseId: recoveryCase.id,
        deviceId: dto.deviceId,
        type: 'CASE_OPENED',
        title: `${dto.type} recovery case opened`,
        description: dto.description,
        metadata: {
          policeCaseNo: dto.policeCaseNo,
          lastKnownLocation: dto.lastKnownLocation,
        },
      },
    });

    const command = await this.commandService.issueCommand(userId, dto.deviceId, {
      command: 'LOST_MODE',
      reason: `Device reported ${dto.type}`,
      payload: {
        lockDevice: true,
        enableLocationTracking: true,
        showOwnerMessage: true,
        ownerMessage:
          'This device has been reported missing. Please contact the owner or local authorities.',
        requireStrongAuth: true,
      },
    });

    await this.prisma.recoveryEvidence.create({
      data: {
        recoveryCaseId: recoveryCase.id,
        deviceId: dto.deviceId,
        type: 'COMMAND_ISSUED',
        title: 'Lost Mode command issued',
        description: 'Backend queued a Lost Mode command for the enrolled device agent.',
        metadata: { commandId: command.id },
      },
    });

    await this.prisma.device.update({
      where: { id: dto.deviceId },
      data: {
        status: 'LOCKED',
        monitoringEnabled: true,
        remoteLockEnabled: true,
        wipeProtectionEnabled: true,
        factoryResetProtectionEnabled: true,
      },
    });

    return this.getCase(userId, recoveryCase.id);
  }

  async ingestAgentHeartbeat(dto: AgentHeartbeatDto) {
    const device = await this.prisma.device.findUnique({
      where: { id: dto.deviceId },
    });

    if (!device) throw new NotFoundException('Device not found');

    await this.prisma.device.update({
      where: { id: dto.deviceId },
      data: {
        status: dto.status ?? 'ONLINE',
        storageUsedGb: dto.storageUsedGb,
        lastSeenAt: new Date(),
      },
    });

    const activeCase = await this.prisma.recoveryCase.findFirst({
      where: {
        deviceId: dto.deviceId,
        status: {
          in: ['OPEN', 'LOST_MODE_ACTIVE'],
        },
      },
      orderBy: { openedAt: 'desc' },
    });

    if (!activeCase) {
      return { ok: true, message: 'Heartbeat received; no active recovery case.' };
    }

    if (dto.location?.lat && dto.location?.lng) {
      await this.prisma.recoveryLocationPoint.create({
        data: {
          recoveryCaseId: activeCase.id,
          deviceId: dto.deviceId,
          lat: dto.location.lat,
          lng: dto.location.lng,
          accuracy: dto.location.accuracy,
          source: 'DEVICE_AGENT',
        },
      });

      await this.prisma.recoveryCase.update({
        where: { id: activeCase.id },
        data: {
          lastKnownLocation: {
            ...dto.location,
            capturedAt: new Date().toISOString(),
            source: 'DEVICE_AGENT',
          },
        },
      });
    }

    await this.prisma.recoveryEvidence.create({
      data: {
        recoveryCaseId: activeCase.id,
        deviceId: dto.deviceId,
        type: 'AGENT_HEARTBEAT',
        title: 'Device agent heartbeat received',
        description: 'The enrolled device agent reported status during active recovery.',
        metadata: {
          battery: dto.battery,
          network: dto.network,
          rooted: dto.rooted,
          simChanged: dto.simChanged,
          agentVersion: dto.agentVersion,
          location: dto.location,
        },
      },
    });

    return { ok: true };
  }

  async getAuditDashboard(userId: string, caseId: string) {
    const recoveryCase = await this.getCase(userId, caseId);

    const commands = await this.prisma.deviceCommand.findMany({
      where: {
        userId,
        deviceId: recoveryCase.deviceId,
      },
      orderBy: { issuedAt: 'desc' },
    });

    return {
      case: recoveryCase,
      commands,
      summary: {
        evidenceCount: recoveryCase.evidence.length,
        locationPoints: recoveryCase.locations.length,
        commandCount: commands.length,
        status: recoveryCase.status,
        lastKnownLocation: recoveryCase.lastKnownLocation,
      },
    };
  }

  async getEvidence(userId: string, caseId: string) {
    await this.getCase(userId, caseId);

    const rows = await this.prisma.recoveryEvidence.findMany({
      where: { recoveryCaseId: caseId },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((row) => ({
      id: row.id,
      type: row.type,
      severity: (row.metadata as Record<string, unknown> | null)?.severity ?? 'INFO',
      title: row.title,
      description: row.description,
      metadata: row.metadata,
      createdAt: row.createdAt,
    }));
  }

  async getLocations(userId: string, caseId: string) {
    await this.getCase(userId, caseId);

    const rows = await this.prisma.recoveryLocationPoint.findMany({
      where: { recoveryCaseId: caseId },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((row) => ({
      id: row.id,
      latitude: row.lat,
      longitude: row.lng,
      address: null,
      accuracy: row.accuracy,
      source: row.source,
      battery: null,
      network: null,
      createdAt: row.createdAt,
    }));
  }

  async getBackups(userId: string, caseId: string) {
    const recoveryCase = await this.getCase(userId, caseId);

    const rows = await this.prisma.deviceBackup.findMany({
      where: { userId, deviceId: recoveryCase.deviceId },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((row) => ({
      id: row.id,
      caseId,
      name: `Backup ${new Date(row.createdAt).toLocaleString()}`,
      type: row.backupType,
      sizeMb: Number(row.sizeBytes) > 0 ? Math.round(Number(row.sizeBytes) / (1024 * 1024)) : 0,
      status: row.status,
      encrypted: row.encrypted,
      integrityHash: row.checksum,
      createdAt: row.createdAt,
    }));
  }

  async getAudit(userId: string, caseId: string) {
    const recoveryCase = await this.getCase(userId, caseId);

    const [logs, commands] = await Promise.all([
      this.prisma.deviceAuditLog.findMany({
        where: { userId, deviceId: recoveryCase.deviceId },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.deviceCommand.findMany({
        where: { userId, deviceId: recoveryCase.deviceId },
        orderBy: { issuedAt: 'desc' },
      }),
    ]);

    const auditRows = [
      ...logs.map((log) => ({
        id: log.id,
        action: log.action,
        actorId: userId,
        actorRole: 'USER',
        ipAddress: log.ipAddress,
        result: log.severity === 'ERROR' ? 'FAILED' : 'SUCCESS',
        metadata: log.metadata,
        createdAt: log.createdAt,
      })),
      ...commands.map((command) => ({
        id: command.id,
        action: command.command,
        actorId: command.userId,
        actorRole: 'USER',
        ipAddress: null,
        result: command.status === 'FAILED' ? 'FAILED' : 'SUCCESS',
        metadata: command.payload,
        createdAt: command.issuedAt,
      })),
    ];

    return auditRows.sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
  }

  async createEvidence(
    userId: string,
    caseId: string,
    body: Record<string, unknown>,
  ) {
    const recoveryCase = await this.getCase(userId, caseId);

    const evidence = await this.prisma.recoveryEvidence.create({
      data: {
        recoveryCaseId: caseId,
        deviceId: recoveryCase.deviceId,
        type: String(body.type ?? 'MANUAL_EVIDENCE'),
        title: String(body.title ?? 'Manual evidence entry'),
        description: body.description ? String(body.description) : null,
        metadata: {
          ...(typeof body.metadata === 'object' && body.metadata !== null
            ? (body.metadata as Record<string, unknown>)
            : {}),
          severity: String(body.severity ?? 'INFO'),
        },
      },
    });

    return {
      id: evidence.id,
      type: evidence.type,
      severity: String(body.severity ?? 'INFO'),
      title: evidence.title,
      description: evidence.description,
      metadata: evidence.metadata,
      createdAt: evidence.createdAt,
    };
  }

  async createLocation(
    userId: string,
    caseId: string,
    body: Record<string, unknown>,
  ) {
    const recoveryCase = await this.getCase(userId, caseId);

    const location = await this.prisma.recoveryLocationPoint.create({
      data: {
        recoveryCaseId: caseId,
        deviceId: recoveryCase.deviceId,
        lat: Number(body.latitude),
        lng: Number(body.longitude),
        accuracy: body.accuracy != null ? Number(body.accuracy) : null,
        source: String(body.source ?? 'GPS'),
      },
    });

    return {
      id: location.id,
      latitude: location.lat,
      longitude: location.lng,
      address: body.address ? String(body.address) : null,
      accuracy: location.accuracy,
      source: location.source,
      battery: body.battery != null ? Number(body.battery) : null,
      network: body.network ? String(body.network) : null,
      createdAt: location.createdAt,
    };
  }

  async createBackup(
    userId: string,
    caseId: string,
    body: Record<string, unknown>,
  ) {
    const recoveryCase = await this.getCase(userId, caseId);
    const sizeMb = Number(body.sizeMb ?? 0);

    const backup = await this.prisma.deviceBackup.create({
      data: {
        userId,
        deviceId: recoveryCase.deviceId,
        backupType: String(body.type ?? 'RECOVERY') as any,
        status: String(body.status ?? 'COMPLETED') as any,
        encrypted: true,
        checksum: body.integrityHash ? String(body.integrityHash) : null,
        sizeBytes: BigInt(Math.max(0, Math.round(sizeMb * 1024 * 1024))),
        metadata: {
          caseId,
          name: body.name ? String(body.name) : 'Recovery backup',
        },
      },
    });

    return {
      id: backup.id,
      caseId,
      name: body.name ? String(body.name) : 'Recovery backup',
      type: backup.backupType,
      sizeMb: sizeMb > 0 ? sizeMb : 0,
      status: backup.status,
      encrypted: backup.encrypted,
      integrityHash: backup.checksum,
      createdAt: backup.createdAt,
    };
  }

  async getLiveSnapshot(userId: string, caseId: string) {
    const recoveryCase = await this.getCase(userId, caseId);

    const [evidenceCount, latestLocation, backupCount, auditCount] = await Promise.all([
      this.prisma.recoveryEvidence.count({ where: { recoveryCaseId: caseId } }),
      this.prisma.recoveryLocationPoint.findFirst({
        where: { recoveryCaseId: caseId },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.deviceBackup.count({ where: { userId, deviceId: recoveryCase.deviceId } }),
      this.prisma.deviceAuditLog.count({ where: { userId, deviceId: recoveryCase.deviceId } }),
    ]);

    return {
      evidenceCount,
      latestLocation: latestLocation
        ? {
            latitude: latestLocation.lat,
            longitude: latestLocation.lng,
            accuracy: latestLocation.accuracy,
            source: latestLocation.source,
            createdAt: latestLocation.createdAt,
          }
        : null,
      backupCount,
      auditCount,
      updatedAt: new Date().toISOString(),
    };
  }
}
