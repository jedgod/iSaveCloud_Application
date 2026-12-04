import { Router, Request, Response, NextFunction } from "express";
import { RealTimeProtectionService } from "./service";

export function createRepRouter(service: RealTimeProtectionService, agentAuth: any): Router {
  const router = Router();
  router.post("/events", agentAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = await service.ingest({
        credential: req.header("x-device-credential") || "",
        deviceId: String(req.header("x-device-id") || ""),
        event: req.body.event,
        rawBody: req.body.rawBody,
        signature: req.header("x-event-signature") || ""
      });
      res.status(202).json(result);
    } catch (e) { next(e); }
  });
  router.post("/disk-posture", agentAuth, async (req: Request, res: Response, next: NextFunction) => {
    try {
      await service.reportDiskPosture({
        credential: req.header("x-device-credential") || "",
        deviceId: String(req.header("x-device-id") || ""),
        posture: req.body.posture, rawBody: req.body.rawBody,
        signature: req.header("x-event-signature") || ""
      });
      res.status(202).json({ accepted: true });
    } catch (e) { next(e); }
  });
  return router;
}
