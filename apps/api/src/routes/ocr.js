const express = require('express');
const sharp = require('sharp');
const {requireAuth} = require('../middleware/auth');
const {pool} = require('../db');
const {allowUpload} = require('../lib/upload-scan-guard');

const router = express.Router();
router.use(requireAuth);

const IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/tiff',
]);

function parseDataUrl(dataUrl) {
  const match = String(dataUrl || '').match(/^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) {
    return null;
  }
  return {
    mimeType: match[1].toLowerCase(),
    base64: match[2].replace(/\s+/g, ''),
  };
}

function safeJsonParse(value) {
  try {
    return JSON.parse(value);
  } catch {
    const match = String(value || '').match(/\{[\s\S]*\}/);
    return match ? JSON.parse(match[0]) : null;
  }
}

function normalizeExtractedDetails(raw) {
  const details = raw && typeof raw === 'object' ? raw : {};
  return {
    documentType: String(details.documentType || ''),
    licenseNumber: String(
      details.licenseNumber ||
        details.customerIdentifier ||
        details.studentId ||
        details.passportNumber ||
        details.certificateNumber ||
        '',
    ).trim(),
    yearIssued: String(details.yearIssued || '').trim(),
    issueDate: String(details.issueDate || '').trim(),
    expiryDate: String(details.expiryDate || '').trim(),
    dateOfBirth: String(details.dateOfBirth || '').trim(),
    fullName: String(details.fullName || '').trim(),
    confidence: Number.isFinite(Number(details.confidence))
      ? Math.max(0, Math.min(1, Number(details.confidence)))
      : 0,
  };
}

function buildPrompt(documentType) {
  return [
    'You are extracting identity document fields for an iSaveCloud device registration form.',
    'Read the image carefully, including small labels and numbers. Return JSON only.',
    'The request may include the original image followed by a normalized copy. Compare them and use the clearest text; normalization does not restore detail that was not captured.',
    'Document type selected by the user:',
    documentType || 'Unknown',
    '',
    'Return this exact JSON shape:',
    JSON.stringify({
      documentType: 'Drivers License | Government ID Card | School ID | Passport | Birth Certificate | Unknown',
      licenseNumber: 'customer identifier, student ID, passport number, or certificate number',
      yearIssued: '4 digit year only, derived from issue date when available',
      issueDate: 'full issue date if visible',
      expiryDate: 'full expiration date, No expiry for birth certificates',
      dateOfBirth: 'birth date if visible, especially for birth certificates',
      fullName: 'name on document if visible',
      confidence: 0.95,
    }),
    '',
    'Rules:',
    '- Drivers licenses and government IDs may call the ID number Customer Identifier.',
    '- School IDs may show ID #, Student ID, or an unlabeled long alphanumeric number. Any number on a student card longer than 10 alphanumeric characters can be the student ID.',
    '- Passports may show Passport No./No du Passeport. Capture the passport number exactly.',
    '- Birth certificates may show Certificate Number and Date of Birth. Birth certificates usually have No expiry.',
    '- Preserve separators inside IDs when they are meaningful, such as G-416-793-040-706, 263.7487.1278B, or 156-80-317361.',
    '- Confidence is a conservative estimate from 0 to 1 for how clearly the requested fields can be read; use a low value if the image is blurry, cropped, shadowed, or glare-obscured.',
    '- Do not invent values. Use empty strings for fields not visible.',
  ].join('\n');
}

async function normalizeImageForOcr(buffer) {
  const image = sharp(buffer, {limitInputPixels: 40_000_000, failOn: 'warning'});
  const metadata = await image.metadata();
  const normalized = await image
    .rotate()
    .resize({width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true})
    .normalise()
    .sharpen({sigma: 0.8, m1: 0.6, m2: 1.2})
    .flatten({background: '#fff'})
    .jpeg({quality: 92, mozjpeg: true})
    .toBuffer();
  return {
    dataUrl: `data:image/jpeg;base64,${normalized.toString('base64')}`,
    width: metadata.width || 0,
    height: metadata.height || 0,
  };
}

async function extractWithOpenAiVision({dataUrl, normalizedDataUrl, documentType}) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    const error = new Error('OPENAI_API_KEY is not configured');
    error.statusCode = 503;
    throw error;
  }

  const model = process.env.OPENAI_VISION_MODEL || 'gpt-4o-mini';
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      response_format: {type: 'json_object'},
      temperature: 0,
      messages: [
        {
          role: 'user',
          content: [
            {type: 'text', text: buildPrompt(documentType)},
            {type: 'image_url', image_url: {url: dataUrl, detail: 'high'}},
            ...(normalizedDataUrl ? [{type: 'image_url', image_url: {url: normalizedDataUrl, detail: 'high'}}] : []),
          ],
        },
      ],
    }),
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(
      payload?.error?.message || `OpenAI vision request failed with ${response.status}`,
    );
    error.statusCode = response.status;
    throw error;
  }

  const content = payload?.choices?.[0]?.message?.content || '{}';
  return normalizeExtractedDetails(safeJsonParse(content));
}

router.post('/ocr/extract-id', async (req, res) => {
  try {
    const {documentType, fileName, dataUrl} = req.body || {};
    const parsed = parseDataUrl(dataUrl);
    if (!parsed) {
      return res.status(400).json({error: 'A base64 data URL image is required.'});
    }
    if (!IMAGE_MIME_TYPES.has(parsed.mimeType)) {
      return res.status(400).json({error: 'Only image files are supported for AI OCR.'});
    }
    if (Buffer.byteLength(parsed.base64, 'base64') > 12 * 1024 * 1024) {
      return res.status(413).json({error: 'Image is too large for OCR extraction.'});
    }

    if (!(await allowUpload({buffer: Buffer.from(parsed.base64, 'base64'), userId: req.auth && req.auth.userId, req, res, pool, route: 'ocr/extract-id', mime: parsed.mimeType}))) return;
    const bytes = Buffer.from(parsed.base64, 'base64');
    let normalizedImage = null;
    try { normalizedImage = await normalizeImageForOcr(bytes); } catch { /* original image is still sent to vision */ }
    const extracted = await extractWithOpenAiVision({
      dataUrl: `data:${parsed.mimeType};base64,${parsed.base64}`,
      normalizedDataUrl: normalizedImage?.dataUrl,
      documentType,
      fileName,
    });
    res.json({
      source: 'openai-vision',
      fileName: String(fileName || ''),
      details: extracted,
      imageQuality: normalizedImage && (normalizedImage.width < 900 || normalizedImage.height < 600) ? 'low-resolution' : 'processed',
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({
      error: error.message || 'AI OCR extraction failed.',
    });
  }
});

module.exports = router;
