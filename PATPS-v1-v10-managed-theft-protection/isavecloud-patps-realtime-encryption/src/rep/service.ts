import { RepPorts } from "./ports";
import { EndpointEvent, DiskPosture } from "../shared/types";
import { evaluateEvent } from "./rules";

const MAX_EVENT_AGE_MS = 5 * 60_000;
const MAX_FUTURE_SKEW_MS = 30_000;

export class RealTimeProtectionService {
  constructor(private readonly ports: RepPorts) {}

  async ingest(input: {
    credential: string; deviceId: string; event: EndpointEvent; rawBody: string; signature: string;
  }): Promise<{ accepted: true; incidentCreated: boolean }> {
    const device = await this.ports.authenticateAgent({ credential: input.credential, deviceId: input.deviceId });
    if (device.revoked || !device.attested || !device.attestedAt ||
        Date.now() - device.attestedAt.getTime() > 15 * 60_000)
      throw new Error("DEVICE_NOT_TRUSTED_OR_ATTESTATION_STALE");

    const occurred = Date.parse(input.event.occurredAt);
    if (!Number.isFinite(occurred) || occurred > Date.now() + MAX_FUTURE_SKEW_MS ||
        Date.now() - occurred > MAX_EVENT_AGE_MS) throw new Error("EVENT_TIMESTAMP_INVALID");

    if (!(await this.ports.verifyEventSignature(device, input.rawBody, input.signature)))
      throw new Error("INVALID_EVENT_SIGNATURE");
    if (!(await this.ports.reserveEventId(device.tenantId, device.deviceId, input.event.eventId)))
      throw new Error("EVENT_REPLAY_DETECTED");

    // Durable event and audit must succeed before acknowledgement.
    await this.ports.persistEvent(device, input.event);
    const detection = evaluateEvent(input.event);
    if (detection) {
      await this.ports.createOrUpdateIncident({
        tenantId: device.tenantId, deviceId: device.deviceId,
        incidentType: detection.incidentType, severity: detection.severity,
        rationale: detection.rationale, eventId: input.event.eventId
      });
    }
    await this.ports.appendAudit({
      tenantId: device.tenantId, deviceId: device.deviceId,
      action: "ENDPOINT_EVENT_INGESTED", eventId: input.event.eventId, outcome: "ACCEPTED"
    });
    return { accepted: true, incidentCreated: !!detection };
  }

  async reportDiskPosture(input: {
    credential: string; deviceId: string; posture: DiskPosture; rawBody: string; signature: string;
  }): Promise<void> {
    const device = await this.ports.authenticateAgent({ credential: input.credential, deviceId: input.deviceId });
    if (device.revoked || !device.attested ||
        !(await this.ports.verifyEventSignature(device, input.rawBody, input.signature)))
      throw new Error("UNTRUSTED_DISK_POSTURE");
    if (Date.now() - Date.parse(input.posture.collectedAt) > 15 * 60_000)
      throw new Error("DISK_POSTURE_STALE");
    await this.ports.persistDiskPosture(device, input.posture);
    await this.ports.appendAudit({
      tenantId: device.tenantId, deviceId: device.deviceId,
      action: "DISK_ENCRYPTION_POSTURE_UPDATED", eventId: input.posture.evidenceDigest, outcome: input.posture.state
    });
  }
}
