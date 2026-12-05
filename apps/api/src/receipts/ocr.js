'use strict';
/**
 * Text extraction for receipts (guide section 8): provider-agnostic, kept separate from triage.
 *
 *   PDFs    the repository's existing text-layer extraction (pdf-parse, services/ownership-documents.js). No data leaves the server.
 *   Images  an OCR provider registered here. None is registered by default: image receipts are stored and reviewed, and the owner
 *           types the details. Sending receipt images to an external OCR/AI service needs the owner's consent and a privacy
 *           review first (guide section 17), so it is deliberately not switched on by this code.
 *
 * A provider implements: async extractText(buffer, mimeType) -> [{pageNumber, text, confidence?}]
 */

const providers = new Map();

/** Registers an OCR provider (for example an Azure Document Intelligence, Textract or self-hosted adapter). */
function registerOcrProvider(name, provider) {
  if (!provider || typeof provider.extractText !== 'function') throw new Error('An OCR provider must implement extractText(buffer, mimeType)');
  providers.set(String(name), provider);
}

function configuredImageProvider() {
  const name = String(process.env.RECEIPT_OCR_PROVIDER || '').trim();
  return name ? providers.get(name) || null : null;
}

/**
 * @returns {Promise<{extractionStatus:'EXTRACTED'|'NO_TEXT'|'OCR_UNAVAILABLE'|'FAILED', text:string, confidence:number|null, provider:string}>}
 */
async function extractReceiptText(buffer, mimeType) {
  if (mimeType === 'application/pdf') {
    const {extractOwnershipMetadata} = require('../services/ownership-documents');
    const result = await extractOwnershipMetadata(buffer, mimeType);
    if (result.extractionStatus === 'EXTRACTED') return {extractionStatus: 'EXTRACTED', text: result.text || '', confidence: null, provider: 'pdf-text-layer'};
    return {extractionStatus: 'NO_TEXT', text: '', confidence: null, provider: 'pdf-text-layer'};
  }
  const provider = configuredImageProvider();
  if (!provider) return {extractionStatus: 'OCR_UNAVAILABLE', text: '', confidence: null, provider: 'none'};
  const pages = await provider.extractText(buffer, mimeType);
  const text = (pages || []).map((page) => String(page.text || '')).join('\n').slice(0, 50_000);
  const scores = (pages || []).map((page) => Number(page.confidence)).filter(Number.isFinite);
  const confidence = scores.length ? Math.max(0, Math.min(1, scores.reduce((a, b) => a + b, 0) / scores.length)) : null;
  return {extractionStatus: text.trim() ? 'EXTRACTED' : 'NO_TEXT', text, confidence, provider: String(process.env.RECEIPT_OCR_PROVIDER)};
}

module.exports = {extractReceiptText, registerOcrProvider};
