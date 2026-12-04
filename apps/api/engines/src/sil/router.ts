import { Router, Request, Response, NextFunction } from "express";
import { SecurityIsolationService } from "./service";
import { SensitiveAction } from "./types";
import { RequestIdentity } from "./ports";

declare global {
  namespace Express {
    interface Request { silIdentity?: RequestIdentity; }
  }
}

const ACTIONS = new Set<SensitiveAction>([
  "DEVICE_LOCK", "LOST_MODE", "BACKUP", "REMOTE_WIPE", "PREVENT_WIPE",
  "RECOVERY_RESTORE", "KEY_ROTATION", "DEVICE_REVOKE"
]);

export function createSilRouter(service: SecurityIsolationService, requireAuth: any): Router {
  const router = Router();
  router.post("/commands", requireAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identity = req.silIdentity;
      if (!identity?.sessionId || !identity.tenantId) return res.status(401).json({ error: "UNAUTHENTICATED" });
      const { deviceId, action, reason, requestId } = req.body ?? {};
      if (typeof deviceId !== "string" || !ACTIONS.has(action) ||
          typeof reason !== "string" || typeof requestId !== "string")
        return res.status(400).json({ error: "INVALID_REQUEST" });
      const result = await service.requestCommand({
        sessionId: identity.sessionId, tenantId: identity.tenantId,
        deviceId, action, reason, requestId
      });
      return res.status(202).json(result);
    } catch (e) { return next(e); }
  });
  return router;
}
