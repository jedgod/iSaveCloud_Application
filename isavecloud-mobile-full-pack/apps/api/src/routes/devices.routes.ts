import { Router } from "express";
import crypto from "crypto";
import { pool } from "../db";
import { requireAuth } from "../middleware/auth";

export const devicesRouter = Router();

function hashValue(value?: string) {
  if (!value) return null;
  return crypto.createHash("sha256").update(value).digest("hex");
}
function fakeEncrypt(value?: string) {
  if (!value) return null;
  return Buffer.from(value).toString("base64");
}

devicesRouter.post("/api/devices/lookup", requireAuth, async (req, res) => {
  const { deviceType, brand, model, modelNumber, imei, osFamily } = req.body;
  const tacPrefix = imei ? String(imei).replace(/\D/g, "").slice(0, 8) : null;
  const result = await pool.query(
    `SELECT * FROM device_catalog WHERE
      ($1::text IS NOT NULL AND model_number = $1)
      OR ($2::text IS NOT NULL AND tac_prefix = $2)
      OR (lower(brand)=lower($3) AND lower(model) LIKE lower($4))
      OR (device_type=$5 AND lower(coalesce(os_family,''))=lower($6) AND lower(model) LIKE lower($4))
     LIMIT 1`,
    [modelNumber ?? null, tacPrefix, brand ?? "", `%${model ?? ""}%`, deviceType ?? "phone", osFamily ?? ""]
  );
  if (!result.rows[0]) return res.json({ matched: false, imageUrl: deviceType === "laptop" || deviceType === "desktop" ? "/devices/generic-computer.png" : "/devices/generic-phone.png" });
  res.json({ matched: true, device: result.rows[0] });
});

devicesRouter.get("/api/devices", requireAuth, async (req, res) => {
  const user = (req as any).user;
  const result = await pool.query("SELECT id, device_name, device_type, registration_source, brand, model, model_number, os_family, os_version, storage_capacity, color, carrier, device_image_url, trust_status, created_at FROM devices WHERE user_id=$1 ORDER BY created_at DESC", [user.id]);
  res.json({ devices: result.rows });
});

devicesRouter.post("/api/devices/register", requireAuth, async (req, res) => {
  const user = (req as any).user;
  const count = await pool.query("SELECT count(*)::int AS total FROM devices WHERE user_id=$1", [user.id]);
  if (user.max_devices && count.rows[0].total >= user.max_devices) {
    return res.status(403).json({ error: "Device limit reached. Upgrade your plan." });
  }
  const p = req.body;
  const imeiHash = hashValue(p.imei);
  const result = await pool.query(
    `INSERT INTO devices(user_id, device_name, device_type, registration_source, brand, model, model_number, os_family, os_version, imei_encrypted, imei_hash, esn_encrypted, serial_number_encrypted, storage_capacity, color, carrier, device_image_url, trust_status)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'verified') RETURNING *`,
    [user.id, p.deviceName, p.deviceType ?? "phone", p.registrationSource ?? "manual", p.brand, p.model, p.modelNumber, p.osFamily, p.osVersion, fakeEncrypt(p.imei), imeiHash, fakeEncrypt(p.esn), fakeEncrypt(p.serialNumber), p.storageCapacity, p.color, p.carrier, p.deviceImageUrl ?? "/devices/generic-phone.png"]
  );
  await pool.query("INSERT INTO activity_logs(user_id, action, description) VALUES($1,'DEVICE_REGISTERED',$2)", [user.id, `Registered ${p.deviceName}`]);
  res.json({ device: result.rows[0] });
});
