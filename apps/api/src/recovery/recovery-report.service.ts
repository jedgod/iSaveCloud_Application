import { Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";

@Injectable()
export class RecoveryReportService {
  constructor(private readonly prisma: PrismaService) {}

  async buildReport(userId: string, recoveryCaseId: string) {
    const recoveryCase = await this.prisma.recoveryCase.findFirst({
      where: { id: recoveryCaseId, userId },
      include: { device: true, evidence: true },
    });

    if (!recoveryCase) {
      throw new NotFoundException("Recovery case not found");
    }

    const commands = await this.prisma.deviceCommand.findMany({
      where: { userId, deviceId: recoveryCase.deviceId },
      orderBy: { issuedAt: "desc" },
      take: 25,
    });
    const heartbeats = await this.prisma.deviceHeartbeat.findMany({
      where: { deviceId: recoveryCase.deviceId },
      orderBy: { createdAt: "desc" },
      take: 25,
    });
    const auditLogs = await this.prisma.deviceAuditLog.findMany({
      where: { userId, deviceId: recoveryCase.deviceId },
      orderBy: { createdAt: "desc" },
      take: 25,
    });
    const backups = await this.prisma.deviceBackup.findMany({
      where: { userId, deviceId: recoveryCase.deviceId },
      orderBy: { createdAt: "desc" },
    });

    const latestHeartbeat = heartbeats[0];
    const locationValue = latestHeartbeat?.gps as { lat?: number; lng?: number } | null;
    const backupCount = backups.length;

    return {
      recoveryCaseId: recoveryCase.id,
      generatedAt: new Date().toISOString(),
      exportName: `police-report-${recoveryCase.id}.json`,
      sections: [
        {
          title: "Case Details",
          items: [
            { label: "Case ID", value: recoveryCase.id },
            { label: "Case Type", value: recoveryCase.type },
            { label: "Case Status", value: recoveryCase.status },
            { label: "Police Case No.", value: recoveryCase.policeCaseNo || "Not assigned" },
            { label: "Opened", value: recoveryCase.openedAt.toISOString() },
          ],
        },
        {
          title: "Device Details",
          items: [
            { label: "Device", value: recoveryCase.device.name },
            { label: "Platform", value: recoveryCase.device.platform || "Unknown" },
            { label: "Serial Number", value: recoveryCase.device.serialNumber || "Not provided" },
            { label: "IMEI", value: recoveryCase.device.imei || "Not provided" },
            { label: "Last Known Location", value: recoveryCase.lastKnownLocation ? JSON.stringify(recoveryCase.lastKnownLocation) : locationValue ? JSON.stringify(locationValue) : "Unavailable" },
          ],
        },
        {
          title: "Evidence Inventory",
          items: [
            { label: "Evidence Items", value: String(recoveryCase.evidence.length) },
            { label: "Commands", value: String(commands.length) },
            { label: "Heartbeats", value: String(heartbeats.length) },
            { label: "Audit Logs", value: String(auditLogs.length) },
            { label: "Backup Snapshots", value: String(backupCount) },
          ],
        },
      ],
      evidence: recoveryCase.evidence,
      commands,
      heartbeats,
      auditLogs,
      backups,
    };
  }

  async buildTimeline(userId: string, recoveryCaseId: string) {
    const report = await this.buildReport(userId, recoveryCaseId);
    return {
      recoveryCaseId: report.recoveryCaseId,
      generatedAt: report.generatedAt,
      evidence: report.evidence,
      commands: report.commands,
      auditLogs: report.auditLogs,
      heartbeats: report.heartbeats,
    };
  }
}
