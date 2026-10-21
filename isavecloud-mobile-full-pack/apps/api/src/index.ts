import express from "express";
import cors from "cors";
import helmet from "helmet";
import dotenv from "dotenv";
import { authRouter } from "./routes/auth.routes";
import { meRouter } from "./routes/me.routes";
import { devicesRouter } from "./routes/devices.routes";
import { activityRouter } from "./routes/activity.routes";
import { billingRouter } from "./routes/billing.routes";

dotenv.config();
const app = express();
app.use(helmet());
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: "2mb" }));
app.get("/api/health", (_req, res) => res.json({ ok: true, service: "iSaveCloud API" }));
app.use(authRouter, meRouter, devicesRouter, activityRouter, billingRouter);
const port = Number(process.env.PORT ?? 4000);
app.listen(port, () => console.log(`iSaveCloud API running on http://localhost:${port}`));
