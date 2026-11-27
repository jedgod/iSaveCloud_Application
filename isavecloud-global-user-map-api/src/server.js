import express from "express";
import pg from "pg";
import { loadConfig } from "./config.js";
import { buildAdminAuth } from "./auth.js";
import adminRoutes, { createInternalRouter } from "./routes.js";

const config = loadConfig();
const { Pool } = pg;
const pool = new Pool({ connectionString: config.databaseUrl, ssl: config.dbSsl ? { rejectUnauthorized: true } : false, max: 20, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000 });
pool.on("error", (error) => console.error("postgres_pool_error", error.code || "unknown"));

const app = express();
app.disable("x-powered-by");
if (config.trustProxy) app.set("trust proxy", 1);
app.use(express.json({ limit: "64kb", strict: true }));
app.use((req,res,next) => {
  const origin = req.headers.origin;
  if (origin && config.corsOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("Access-Control-Allow-Methods", "GET, PUT, DELETE, OPTIONS");
  }
  if (req.method === "OPTIONS") return res.status(204).end();
  next();
});
app.use((req,res,next) => { req.db = pool; next(); });
app.get("/healthz", async (_req,res) => {
  try { await pool.query("SELECT 1"); res.json({status:"ok"}); }
  catch { res.status(503).json({status:"unavailable"}); }
});
app.use("/api/v1/admin", buildAdminAuth(config), adminRoutes);
app.use(createInternalRouter(pool, config));
app.use((error, _req, res, _next) => {
  console.error("api_error", error.code || "unknown");
  res.status(500).json({error:"internal_error",message:"The request could not be completed"});
});

const server = app.listen(config.port, () => console.log(`iSaveCloud Global User Map API listening on ${config.port}`));
async function shutdown(signal) {
  console.log(`received ${signal}`);
  server.close(async () => { await pool.end(); process.exit(0); });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
