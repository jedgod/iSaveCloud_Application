import { DiskPosture, TrustedDeviceContext } from "../shared/types";

export interface DfePorts {
  loadTrustedDevice(tenantId: string, deviceId: string): Promise<TrustedDeviceContext>;
  requireOwnerOrAuthorizedAdmin(actorId: string, tenantId: string, objectId: string): Promise<void>;
  appendAudit(input: {
    tenantId: string; actorId: string; action: string; objectId: string; outcome: string;
  }): Promise<void>;
  latestDiskPosture(tenantId: string, deviceId: string): Promise<DiskPosture | null>;
}
