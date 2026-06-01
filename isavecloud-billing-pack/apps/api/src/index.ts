import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import { billingRouter } from "./routes/billing.routes";

dotenv.config();

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "iSaveCloud API" }));
app.use(billingRouter);

const port = Number(process.env.PORT ?? 4000);
app.listen(port, () => console.log(`API running on http://localhost:${port}`));
