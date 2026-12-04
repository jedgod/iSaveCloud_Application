import { DiskPosture, EndpointEvent, TrustedDeviceContext } from "../shared/types";

export interface RepPorts {
  authenticateAgent(input: { credential: string; deviceId: string }): Promise<TrustedDeviceContext>;
  verifyEventSignature(device: TrustedDeviceContext, body: string, signature: string): Promise<boolean>;
  reserveEventId(tenantId: string, deviceId: string, eventId: string): Promise<boolean>;
  persistEvent(device: TrustedDeviceContext, event: EndpointEvent): Promise<void>;
  createOrUpdateIncident(input: {
    tenantId: string; deviceId: string; incidentType: string; severity: string;
    rationale: string; eventId: string;
  }): Promise<void>;
  appendAudit(input: {
    tenantId: string; deviceId: string; action: string; eventId: string; outcome: string;
  }): Promise<void>;
  persistDiskPosture(device: TrustedDeviceContext, posture: DiskPosture): Promise<void>;
}
