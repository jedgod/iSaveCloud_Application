const {Router} = require('express');
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const {pool} = require('../db');
const {resolveUserId} = require('../lib/request-user');
const {requireAuth} = require('../middleware/auth');
const {allowUpload} = require('../lib/upload-scan-guard');
const {ensureOnce} = require('../lib/schema-once');

const router = Router();
router.use(requireAuth);

const UPLOAD_ROOT =
  process.env.REGISTRATION_UPLOAD_ROOT ||
  path.resolve(__dirname, '../../../..', 'data_upload_c-tainer');

const MIME_EXTENSIONS = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/bmp': '.bmp',
  'image/tiff': '.tiff',
  'application/pdf': '.pdf',
  'image/heic': '.heic',
  'image/heif': '.heif',
};

// Uploaded bytes must actually look like the declared type (a data URL's MIME is attacker-controlled).
const SIGNATURES = {
  'image/png': b => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/jpeg': b => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/jpg': b => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/gif': b => b.length > 6 && b.subarray(0, 4).toString('latin1') === 'GIF8',
  'image/webp': b => b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  'image/bmp': b => b.length > 2 && b.subarray(0, 2).toString('latin1') === 'BM',
  'image/tiff': b => b.length > 4 && (b.subarray(0, 4).equals(Buffer.from([0x49, 0x49, 0x2a, 0x00])) || b.subarray(0, 4).equals(Buffer.from([0x4d, 0x4d, 0x00, 0x2a]))),
  'application/pdf': b => b.length > 5 && b.subarray(0, 5).toString('latin1') === '%PDF-',
  'image/heic': b => b.length > 12 && b.subarray(4, 8).toString('latin1') === 'ftyp',
  'image/heif': b => b.length > 12 && b.subarray(4, 8).toString('latin1') === 'ftyp',
};
const MAX_UPLOADS_PER_USER = Math.max(1, Number(process.env.REGISTRATION_UPLOAD_MAX_PER_USER || 200));

function parseDataUrl(dataUrl) {
  const match = String(dataUrl || '').match(/^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) return null;
  return {
    mimeType: match[1].toLowerCase(),
    bytes: Buffer.from(match[2].replace(/\s+/g, ''), 'base64'),
  };
}

function cleanFileName(value) {
  const parsed = path.parse(String(value || 'upload'));
  const name = parsed.name.replace(/[^a-z0-9._-]/gi, '-').replace(/-+/g, '-');
  return name || 'upload';
}

function extensionFor(mimeType) {
  return MIME_EXTENSIONS[mimeType] || '.bin';
}

function folderForUpload({uploadKind, documentType}) {
  if (String(uploadKind || '').toLowerCase() === 'profile-photo') {
    return 'passport-pic';
  }
  if (String(uploadKind || '').toLowerCase() === 'device-image') {
    return 'DeviceImage';
  }
  if (/birth/i.test(documentType || '')) return 'BirthCert';
  if (/school|student/i.test(documentType || '')) return 'StdID';
  if (/passport/i.test(documentType || '')) return 'Licence';
  if (/government|driver|driving|licen[cs]e|id card/i.test(documentType || '')) {
    return 'Licence';
  }
  return 'Licence';
}

function ensureUploadSchema() {
  return ensureOnce('registration-uploads', ensureUploadSchemaDdl);
}

async function ensureUploadSchemaDdl(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS registration_uploads (
      id TEXT PRIMARY KEY,
      "userId" TEXT NOT NULL,
      "deviceId" TEXT,
      "deviceRegistrationCode" TEXT,
      "uploadKind" TEXT NOT NULL,
      "documentType" TEXT,
      "storageFolder" TEXT NOT NULL,
      "storagePath" TEXT NOT NULL,
      "originalFileName" TEXT NOT NULL,
      "mimeType" TEXT NOT NULL,
      "sizeBytes" INTEGER NOT NULL,
      metadata JSONB,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_registration_uploads_registration_code
      ON registration_uploads("deviceRegistrationCode")
  `);
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_registration_uploads_user_id
      ON registration_uploads("userId", "createdAt" DESC)
  `);
}

router.get('/registration-uploads', async (req, res) => {
  try {
    await ensureUploadSchema();
    const code = String(req.query.code || '');
    if (!/^ISC-[A-Z0-9-]{8,64}$/.test(code)) return res.status(400).json({error: 'Invalid registration code.'});
    const result = await pool.query(`SELECT id,"uploadKind","documentType","originalFileName","mimeType","deviceId" FROM registration_uploads WHERE "userId"=$1 AND "deviceRegistrationCode"=$2 ORDER BY "createdAt" DESC`, [String(req.auth.userId), code]);
    res.set('Cache-Control', 'private, no-store');
    res.json({uploads: result.rows});
  } catch { res.status(503).json({error: 'Unable to resume registration uploads.'}); }
});

router.post('/registration-uploads', async (req, res) => {
  try {
    await ensureUploadSchema();
    const userId = String(req.auth?.userId || resolveUserId(req, {body: req.body}));
    const {
      uploadKind = 'id-document',
      documentType = '',
      fileName = 'upload',
      dataUrl,
      deviceRegistrationCode = '',
      metadata = {},
    } = req.body || {};
    const parsed = parseDataUrl(dataUrl);
    if (!parsed) {
      return res.status(400).json({error: 'A base64 data URL file is required.'});
    }
    if (parsed.bytes.length > 15 * 1024 * 1024) {
      return res.status(413).json({error: 'Uploaded file is too large.'});
    }
    const signatureCheck = SIGNATURES[parsed.mimeType];
    if (!MIME_EXTENSIONS[parsed.mimeType] || !signatureCheck || !signatureCheck(parsed.bytes)) {
      return res.status(415).json({error: 'Unsupported or mismatched file type.'});
    }
    if (!(await allowUpload({buffer: parsed.bytes, userId, req, res, pool, route: 'registration-uploads', mime: parsed.mimeType}))) return;
    const existing = await pool.query('SELECT COUNT(*)::int AS count FROM registration_uploads WHERE "userId" = $1', [String(userId)]);
    if (Number(existing.rows[0]?.count || 0) >= MAX_UPLOADS_PER_USER) {
      return res.status(429).json({error: 'Upload limit reached for this account.'});
    }

    const storageFolder = folderForUpload({uploadKind, documentType});
    const targetDirectory = path.join(UPLOAD_ROOT, storageFolder);
    await fs.mkdir(targetDirectory, {recursive: true});

    const id = crypto.randomUUID();
    const storedName = `${new Date().toISOString().replace(/[:.]/g, '-')}-${id}-${cleanFileName(
      fileName,
    )}${extensionFor(parsed.mimeType)}`;
    const storagePath = path.join(targetDirectory, storedName);
    await fs.writeFile(storagePath, parsed.bytes);

    await pool.query(
      `
        INSERT INTO registration_uploads (
          id, "userId", "deviceRegistrationCode", "uploadKind", "documentType",
          "storageFolder", "storagePath", "originalFileName", "mimeType",
          "sizeBytes", metadata
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb)
      `,
      [
        id,
        String(userId),
        String(deviceRegistrationCode || ''),
        String(uploadKind),
        String(documentType || ''),
        storageFolder,
        storagePath,
        String(fileName || 'upload'),
        parsed.mimeType,
        parsed.bytes.length,
        JSON.stringify(metadata || {}),
      ],
    );

    res.status(201).json({
      id,
      storageFolder,
      storagePath: `${storageFolder}/${storedName}`, // relative; the absolute server path is never returned
      originalFileName: String(fileName || 'upload'),
      sizeBytes: parsed.bytes.length,
    });
  } catch (error) {
    res.status(500).json({error: error.message || 'Failed to store uploaded file.'});
  }
});

router.post('/registration-uploads/link-device', async (req, res) => {
  try {
    await ensureUploadSchema();
    const userId = String(req.auth?.userId || resolveUserId(req, {body: req.body}));
    const {deviceRegistrationCode, deviceId} = req.body || {};
    if (!deviceRegistrationCode || !deviceId) {
      return res.status(400).json({error: 'deviceRegistrationCode and deviceId are required.'});
    }
    const owned = await pool.query('SELECT 1 FROM devices WHERE id = $1 AND "userId" = $2', [String(deviceId), String(userId)]);
    if (!owned.rowCount) {
      return res.status(404).json({error: 'Device not found.'});
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const linked = await require('../services/registration-evidence').linkRegistrationEvidence(client, {userId, deviceId: String(deviceId), code: String(deviceRegistrationCode), uploadIds: req.body.uploadIds});
      await client.query('COMMIT');
      res.json({linked});
    } catch (error) {
      await client.query('ROLLBACK');
      res.status(error.status || 503).json({code: error.code, error: error.status ? error.message : 'Unable to link evidence.'});
    } finally { client.release(); }
  } catch (error) {
    res.status(500).json({error: error.message || 'Failed to link uploaded files.'});
  }
});

module.exports = router;
