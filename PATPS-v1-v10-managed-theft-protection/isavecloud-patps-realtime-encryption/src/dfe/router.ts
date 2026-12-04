import { Router, Request, Response, NextFunction } from "express";
import { FileEncryptionService, EncryptedObject } from "./crypto";
import { DfePorts } from "./ports";
import { evaluateDiskEncryption } from "./policy";

export function createDfeRouter(fileCrypto: FileEncryptionService, ports: DfePorts, requireAuth: any): Router {
  const router = Router();

  // Host application must enforce upload size limits, malware scanning and object ownership.
  router.post("/files/:objectId/encrypt", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { tenantId, actorId } = (req as any).auth;
      await ports.requireOwnerOrAuthorizedAdmin(actorId, tenantId, req.params.objectId);
      const plaintext = Buffer.from(req.body.base64Content, "base64");
      if (plaintext.length > 8 * 1024 * 1024) return res.status(413).json({ error: "OBJECT_TOO_LARGE_USE_STREAMING" });
      const encrypted = await fileCrypto.encrypt({ tenantId, objectId: req.params.objectId, plaintext });
      await ports.appendAudit({ tenantId, actorId, action: "FILE_ENCRYPTED", objectId: req.params.objectId, outcome: "SUCCESS" });
      return res.status(201).json({ ...encrypted, ciphertext: encrypted.ciphertext.toString("base64") });
    } catch (e) { next(e); }
  });

  router.get("/devices/:deviceId/encryption-status", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { tenantId } = (req as any).auth;
      const device = await ports.loadTrustedDevice(tenantId, req.params.deviceId);
      if (device.tenantId !== tenantId) return res.status(404).json({ error: "DEVICE_NOT_FOUND" });
      const posture = await ports.latestDiskPosture(tenantId, device.deviceId);
      return res.json({ posture, policy: evaluateDiskEncryption(posture) });
    } catch (e) { next(e); }
  });
  return router;
}
