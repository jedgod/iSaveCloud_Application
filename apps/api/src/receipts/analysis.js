'use strict';
/**
 * Receipt validation and AI-assisted triage (guide sections 9 to 12). Pure: no I/O.
 *
 * Triage is a set of narrow, explainable analyzers, not an opaque "fraud detector". It assists and prioritizes human
 * review. It never declares a receipt fraudulent, never claims an image is AI-generated, never establishes ownership,
 * never rejects or deletes anything and never recommends a device command. Every finding says what it is based on.
 */

const crypto = require('crypto');

const SCHEMA_VERSION = 'receipt-triage-v1';
const DOCUMENT_TYPES = new Set(['PURCHASE_RECEIPT', 'INVOICE', 'WARRANTY', 'PROOF_OF_PURCHASE', 'SHIPPING_RECORD', 'OTHER']);
const FINDING_CATEGORIES = new Set(['DUPLICATE', 'INCONSISTENCY', 'POSSIBLE_EDIT', 'SYNTHETIC_MEDIA_SIGNAL', 'MISSING_INFORMATION', 'OTHER']);
const SEVERITIES = new Set(['INFO', 'LOW', 'MEDIUM', 'HIGH']);
// Claims no analyzer may make, whatever produced the text (rule set or a model adapter).
const FORBIDDEN_CLAIMS = /\b(fraud(ulent)?|forg(ed|ery)|fake|stolen|criminal|lock|wipe|disable)\b/i;

function finiteOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : null;
}

function cents(n) {
  return Math.round(n * 100);
}

function normalizeText(value, max = 160) {
  return String(value || '').normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function normalizeMerchant(value) {
  return String(value || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 160);
}

function normalizeReceiptNumber(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 100);
}

function isoDate(value) {
  const text = String(value || '').trim().replace(/[/.]/g, '-');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const parsed = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === text ? text : null;
}

/** Luhn check used by IMEI. */
function luhnValid(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

/** IMEI / serial candidates found in receipt text. Raw values are returned to the caller only for hashing and masking. */
function findIdentifiers(text) {
  const source = String(text || '');
  const imeis = new Set();
  for (const match of source.matchAll(/\b(?:IMEI\s*[:#]?\s*)?(\d{15})\b/gi)) if (luhnValid(match[1])) imeis.add(match[1]);
  const serials = new Set();
  for (const match of source.matchAll(/\b(?:S\/N|SN|Serial(?:\s*(?:No\.?|Number))?)\s*[:#]?\s*([A-Z0-9-]{6,30})\b/gi)) {
    const value = match[1].toUpperCase();
    if (!imeis.has(value)) serials.add(value);
  }
  return {imeis: [...imeis].slice(0, 10), serials: [...serials].slice(0, 10)};
}

function maskIdentifier(value) {
  const text = String(value || '');
  return text.length <= 4 ? '****' : `${'*'.repeat(Math.min(8, text.length - 4))}${text.slice(-4)}`;
}

/** Extract candidate fields from receipt text (PDF text layer or OCR output). Candidates only: the user confirms. */
function extractCandidates(text) {
  const raw = String(text || '');
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const amount = (label) => {
    const match = raw.match(new RegExp(`(?:^|\\n)\\s*(?:${label})\\s*:?\\s*(?:[A-Z]{3}\\s*)?[$€£]?\\s*(-?[0-9]{1,3}(?:[,][0-9]{3})*(?:\\.[0-9]{2})|-?[0-9]+(?:[.,][0-9]{2})?)`, 'im'));
    return match ? finiteOrNull(match[1].replace(/,(?=\d{3}\b)/g, '').replace(',', '.')) : null;
  };
  const dateMatch = raw.match(/\b(20\d{2}[-/.](?:0?[1-9]|1[0-2])[-/.](?:0?[1-9]|[12]\d|3[01]))\b/);
  const currency = raw.match(/\b(USD|EUR|GBP|CAD|AUD|JPY|CHF|NGN|INR|MXN|BRL|ZAR)\b/) || (raw.includes('$') ? ['USD', 'USD'] : raw.includes('€') ? ['EUR', 'EUR'] : raw.includes('£') ? ['GBP', 'GBP'] : null);
  const number = raw.match(/(?:invoice|order|receipt|transaction)\s*(?:no\.?|number|#)?\s*[:#]?\s*([A-Z0-9-]{4,})/i);
  const card = raw.match(/(?:\*{2,}|x{2,}|ending(?: in)?)\s*(\d{4})\b/i);
  return {
    merchantName: normalizeText(lines[0]) || null,
    purchaseDate: dateMatch ? isoDate(dateMatch[1].replace(/[/.]/g, '-').replace(/-(\d)(?=-|$)/g, '-0$1')) : null,
    currency: currency ? currency[1] : null,
    subtotal: amount('sub\\s*-?total'),
    tax: amount('(?:sales\\s+)?tax'),
    totalAmount: amount('(?:grand\\s+)?total|amount due|total due'),
    invoiceNumber: number ? normalizeReceiptNumber(number[1]) : null,
    paymentLast4: card ? card[1] : null,
  };
}

/** Same-account near-duplicate key from CONFIRMED fields. Null when there is not enough to compare. */
function receiptFingerprint(m) {
  const merchant = normalizeMerchant(m.merchantName);
  const date = isoDate(m.purchaseDate);
  const total = finiteOrNull(m.totalAmount);
  if (!merchant || !date || total === null) return null;
  return crypto.createHash('sha256')
    .update([merchant, normalizeReceiptNumber(m.invoiceNumber), date, String(m.currency || '').toUpperCase(), cents(total)].join('|'))
    .digest('hex');
}

/** Validation of the owner's confirmed fields. Throws a 400 with a readable message; never trusts client keys. */
function validateConfirmation(input, now = new Date()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw badRequest('Receipt details must be an object.');
  const merchantName = normalizeText(input.merchantName);
  if (!merchantName) throw badRequest('Merchant name is required.');
  const purchaseDate = isoDate(input.purchaseDate);
  if (!purchaseDate) throw badRequest('Purchase date must be a valid date in YYYY-MM-DD form.');
  if (new Date(`${purchaseDate}T00:00:00Z`).getTime() > now.getTime() + 86400000) throw badRequest('Purchase date cannot be in the future.');
  const totalAmount = finiteOrNull(input.totalAmount);
  if (totalAmount === null || totalAmount < 0 || totalAmount > 1e9) throw badRequest('Enter a valid non-negative total amount.');
  const currency = String(input.currency || '').trim().toUpperCase();
  if (currency && !/^[A-Z]{3}$/.test(currency)) throw badRequest('Currency must be a three-letter ISO 4217 code.');
  const optionalAmount = (name) => {
    const value = finiteOrNull(input[name]);
    if (value !== null && (value < 0 || value > 1e9)) throw badRequest(`Enter a valid non-negative ${name}.`);
    return value === null ? null : value.toFixed(2);
  };
  const documentType = String(input.documentType || 'PURCHASE_RECEIPT').toUpperCase();
  if (!DOCUMENT_TYPES.has(documentType)) throw badRequest('Unsupported document type.');
  const futureDate = (name) => {
    if (input[name] == null || input[name] === '') return null;
    const value = isoDate(input[name]);
    if (!value) throw badRequest(`${name} must be a valid date in YYYY-MM-DD form.`);
    if (value < purchaseDate) throw badRequest(`${name} cannot be before the purchase date.`);
    return value;
  };
  const last4 = String(input.paymentLast4 || '').trim();
  if (last4 && !/^\d{4}$/.test(last4)) throw badRequest('Only the last four digits of a payment card may be stored.');
  return {
    documentType,
    fields: {
      merchantName,
      purchaseDate,
      totalAmount: totalAmount.toFixed(2),
      subtotal: optionalAmount('subtotal'),
      tax: optionalAmount('tax'),
      currency: currency || null,
      invoiceNumber: normalizeReceiptNumber(input.invoiceNumber) || null,
      paymentLast4: last4 || null,
      notes: normalizeText(input.notes, 500) || null,
    },
    warrantyUntil: futureDate('warrantyUntil'),
    returnUntil: futureDate('returnUntil'),
  };
}

function badRequest(message) {
  return Object.assign(new Error(message), {statusCode: 400});
}

function finding(category, severity, explanation, evidenceReferences, confidence) {
  return {category, severity, explanation, evidenceReferences, confidence};
}

/**
 * Rule-based triage of one receipt (the default analyzer provider). Input fields are candidates or confirmed values.
 * @returns {{classification:string, findings:object[], limitations:string[], requiresHumanReview:boolean}}
 */
function triageReceipt({fields = {}, text = '', extractionStatus = null, exactDuplicate = false, nearDuplicate = false, now = new Date()}) {
  const findings = [];
  const subtotal = finiteOrNull(fields.subtotal);
  const tax = finiteOrNull(fields.tax);
  const total = finiteOrNull(fields.totalAmount);

  for (const [name, label] of [['merchantName', 'merchant'], ['purchaseDate', 'purchase date'], ['totalAmount', 'total']]) {
    if (fields[name] === null || fields[name] === undefined || fields[name] === '') {
      findings.push(finding('MISSING_INFORMATION', 'LOW', `No ${label} could be read; enter it during review.`, [`field:${name}`], 1));
    }
  }
  if (fields.currency && !/^[A-Z]{3}$/.test(String(fields.currency))) {
    findings.push(finding('INCONSISTENCY', 'LOW', 'The currency is not a three-letter ISO 4217 code.', ['field:currency'], 1));
  }
  if (subtotal !== null && tax !== null && total !== null && Math.abs(cents(subtotal) + cents(tax) - cents(total)) > 2) {
    findings.push(finding('INCONSISTENCY', 'MEDIUM',
      `Subtotal ${subtotal.toFixed(2)} plus tax ${tax.toFixed(2)} is ${(subtotal + tax).toFixed(2)}, not the total ${total.toFixed(2)}. Discounts, tips or fees may explain it.`,
      ['field:subtotal', 'field:tax', 'field:totalAmount'], 1));
  }
  if ((subtotal !== null && subtotal < 0) || (tax !== null && tax < 0) || (total !== null && total < 0)) {
    findings.push(finding('INCONSISTENCY', 'MEDIUM', 'A negative amount was read; this can be a refund or a reading error.', ['field:totalAmount'], 1));
  }
  const date = isoDate(fields.purchaseDate);
  if (date && new Date(`${date}T00:00:00Z`).getTime() > now.getTime() + 86400000) {
    findings.push(finding('INCONSISTENCY', 'MEDIUM', 'The purchase date read from the receipt is in the future.', ['field:purchaseDate'], 1));
  }
  if (exactDuplicate) findings.push(finding('DUPLICATE', 'LOW', 'This exact file is already in your vault.', ['sha256'], 1));
  if (nearDuplicate) {
    findings.push(finding('DUPLICATE', 'LOW', 'Another receipt in your vault has the same merchant, date, total and receipt number. It may be a second copy.', ['fingerprint'], 0.8));
  }

  const limitations = [];
  if (extractionStatus === 'OCR_UNAVAILABLE') limitations.push('This is an image and no OCR provider is configured, so no text was read. Enter the details yourself.');
  if (extractionStatus === 'NO_TEXT') limitations.push('The PDF has no readable text layer (it may be a scan). Enter the details yourself.');
  limitations.push('These checks cover arithmetic, missing fields and duplicates within your account only.');
  limitations.push('No check here can prove a receipt is genuine, edited or AI-generated, or who owns the item.');

  const lowered = String(text || '').toLowerCase();
  // With no text to read, the owner's own description (a receipt upload) stands.
  const classification = !lowered.trim() ? 'PURCHASE_RECEIPT'
    : /\binvoice\b/.test(lowered) ? 'INVOICE'
      : /\bwarranty\b/.test(lowered) ? 'WARRANTY'
        : /\b(shipped|tracking number|delivery)\b/.test(lowered) ? 'SHIPPING_RECORD'
          : /\b(receipt|total|subtotal|tax|thank you)\b/.test(lowered) ? 'PURCHASE_RECEIPT' : 'OTHER';

  return {classification, findings, limitations, requiresHumanReview: findings.some((f) => f.severity !== 'INFO') || extractionStatus !== 'EXTRACTED'};
}

/**
 * Runtime schema check for ANY analyzer output (rule set or a future model adapter). Malformed output is rejected; claims of
 * fraud, forgery or device actions are refused outright, so a model can never put them in front of a user.
 */
function validateAnalysisResult(result) {
  const fail = (why) => Object.assign(new Error(`Analysis output rejected: ${why}`), {code: 'ANALYSIS_OUTPUT_INVALID'});
  if (!result || typeof result !== 'object') throw fail('not an object');
  if (typeof result.classification !== 'string' || !DOCUMENT_TYPES.has(result.classification)) throw fail('classification');
  if (!Array.isArray(result.findings) || result.findings.length > 50) throw fail('findings');
  if (!Array.isArray(result.limitations) || result.limitations.some((l) => typeof l !== 'string')) throw fail('limitations');
  if (typeof result.requiresHumanReview !== 'boolean') throw fail('requiresHumanReview');
  const findings = result.findings.map((f) => {
    if (!f || !FINDING_CATEGORIES.has(f.category) || !SEVERITIES.has(f.severity)) throw fail('finding category/severity');
    if (typeof f.explanation !== 'string' || !f.explanation.trim() || f.explanation.length > 600) throw fail('finding explanation');
    if (FORBIDDEN_CLAIMS.test(f.explanation)) throw fail('unsupported claim');
    if (!Array.isArray(f.evidenceReferences) || !f.evidenceReferences.length || f.evidenceReferences.some((r) => typeof r !== 'string')) throw fail('finding without evidence reference');
    if (typeof f.confidence !== 'number' || f.confidence < 0 || f.confidence > 1) throw fail('confidence');
    return {category: f.category, severity: f.severity, explanation: f.explanation.trim(), evidenceReferences: f.evidenceReferences.slice(0, 10), confidence: f.confidence};
  });
  return {classification: result.classification, findings, limitations: result.limitations.slice(0, 10), requiresHumanReview: result.requiresHumanReview};
}

function sha256(value) {
  return crypto.createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
}

module.exports = {
  SCHEMA_VERSION,
  extractCandidates,
  findIdentifiers,
  isoDate,
  luhnValid,
  maskIdentifier,
  normalizeMerchant,
  normalizeReceiptNumber,
  receiptFingerprint,
  sha256,
  triageReceipt,
  validateAnalysisResult,
  validateConfirmation,
};
