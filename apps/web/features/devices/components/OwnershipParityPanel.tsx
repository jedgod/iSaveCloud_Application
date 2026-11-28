'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import type {OwnershipDocument, OwnershipEvidenceEvent} from '@isavecloud/shared-contracts';
import {
  extractOwnershipDocument,
  getOwnershipDocumentDownloadUrl,
  getOwnershipEvidenceTimeline,
  listOwnershipDocuments,
  uploadOwnershipDocument,
  type OwnershipDocumentType,
  type OwnershipMetadataInput,
  type OwnershipUploadResult,
} from '../services/ownership-documents.api';
import {useI18n} from '@/components/i18n-provider';

function pretty(value: string) {
  return value.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, character => character.toUpperCase());
}

const TYPES: Array<{id: OwnershipDocumentType; label: string}> = [
  {id: 'PURCHASE_RECEIPT', label: 'Purchase receipt'},
  {id: 'INVOICE', label: 'Invoice'},
  {id: 'WARRANTY_CARD', label: 'Warranty card'},
  {id: 'DEVICE_BOX', label: 'Device box photo'},
  {id: 'DEVICE_PHOTO', label: 'Device photo'},
];
const MAX_BYTES = 15 * 1024 * 1024;
const EMPTY: OwnershipMetadataInput = {merchantName: '', purchaseDate: '', totalAmount: '', invoiceNumber: '', purchaserName: '', deviceIdentifier: ''};
const MATCH_TEXT: Record<OwnershipUploadResult['identifierMatch'], {text: string; tone: string}> = {
  MATCH: {text: 'The serial number / IMEI on the document matches this device.', tone: 'text-emerald-300'},
  NO_MATCH: {text: 'The serial number / IMEI on the document does NOT match the one on record for this device. Check both before relying on this document.', tone: 'text-amber-300'},
  NOT_PROVIDED: {text: 'No serial number / IMEI was entered from the document, so it could not be matched to the device.', tone: 'text-slate-300'},
  NOTHING_ON_RECORD: {text: 'This device has no serial number or IMEI recorded yet, so the document could not be matched. Add them under Overview, then upload again if needed.', tone: 'text-slate-300'},
};

/** Upload proof of ownership (receipt, invoice, warranty, box or device photo) for a device that is already registered. A reviewer approves it; nothing is verified by uploading alone. */
function OwnershipUpload({deviceId, onUploaded}: {deviceId: string; onUploaded: () => void}) {
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<OwnershipDocumentType>('PURCHASE_RECEIPT');
  const [file, setFile] = useState<File | null>(null);
  const [values, setValues] = useState<OwnershipMetadataInput>(EMPTY);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<OwnershipUploadResult | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const needsDetails = type === 'PURCHASE_RECEIPT' || type === 'INVOICE';
  const set = (key: keyof OwnershipMetadataInput, value: string) => setValues(current => ({...current, [key]: value}));

  async function choose(next: File | null) {
    setError('');
    setResult(null);
    setFile(next);
    if (!next) return;
    if (next.size > MAX_BYTES) { setError('That file is larger than 15 MB.'); setFile(null); return; }
    if (next.type === 'application/pdf' || /\.pdf$/i.test(next.name)) {
      setReading(true);
      try {
        const out = await extractOwnershipDocument(next);
        setValues(current => ({...current, ...Object.fromEntries(Object.entries(out.suggestedMetadata || {}).filter(([, value]) => value))}));
      } catch { /* reading is a convenience: the owner can fill the fields in */ }
      finally { setReading(false); }
    }
  }
  function problem(): string | null {
    if (!file) return 'Choose a file first.';
    if (needsDetails) {
      if (!values.merchantName.trim()) return 'Enter the store or seller name.';
      if (!/^\d{4}-\d{2}-\d{2}$/.test(values.purchaseDate)) return 'Enter the purchase date.';
      if (new Date(`${values.purchaseDate}T00:00:00Z`) > new Date()) return 'The purchase date cannot be in the future.';
      if (values.totalAmount && !(Number(values.totalAmount) >= 0)) return 'Enter the total as a number.';
    }
    return null;
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const issue = problem();
    if (issue) return setError(issue);
    setBusy(true);
    setError('');
    try {
      const saved = await uploadOwnershipDocument(deviceId, {file: file as File, type, metadata: values});
      setResult(saved);
      setFile(null);
      setValues(EMPTY);
      if (input.current) input.current.value = '';
      onUploaded();
    } catch (cause) {
      const raw = cause instanceof Error ? cause.message : 'The upload failed.';
      try { setError(JSON.parse(raw).error || raw); } catch { setError(raw); }
    } finally {
      setBusy(false);
    }
  }
  const field = (key: keyof OwnershipMetadataInput, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block">
      <span className="text-[11px] font-medium text-slate-400">{label}</span>
      <input value={values[key]} onChange={event => set(key, event.target.value)} autoComplete="off" className="mt-0.5 h-8 w-full rounded-md border border-[#245078] bg-[#071321] px-2 text-[12px] text-white outline-none placeholder:text-slate-600 focus:border-cyan-400" {...props} />
    </label>
  );
  if (!open && !result) {
    return <button type="button" onClick={() => setOpen(true)} className="flex h-8 w-full items-center justify-center rounded-lg border border-dashed border-cyan-500/50 text-[12px] font-bold text-cyan-300 hover:bg-cyan-500/10">Upload ownership proof (receipt, invoice, warranty or photo)</button>;
  }
  return (
    <form onSubmit={submit} className="space-y-2 rounded-lg border border-cyan-500/30 bg-[#0a1c30] p-3" aria-label="Upload ownership proof">
      <p className="text-[11.5px] leading-4 text-slate-300">Upload proof that you own this device. A PDF, JPG, PNG, WEBP or HEIC up to 15 MB. A reviewer checks it; uploading alone does not verify the device.</p>
      <label className="block">
        <span className="text-[11px] font-medium text-slate-400">Document type</span>
        <select value={type} onChange={event => setType(event.target.value as OwnershipDocumentType)} className="mt-0.5 h-8 w-full rounded-md border border-[#245078] bg-[#071321] px-2 text-[12px] text-white outline-none focus:border-cyan-400">
          {TYPES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      <label className="block">
        <span className="text-[11px] font-medium text-slate-400">File</span>
        <input ref={input} type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.heif,application/pdf,image/*" onChange={event => void choose(event.target.files?.[0] || null)} className="mt-0.5 block w-full text-[12px] text-slate-300 file:mr-2 file:h-8 file:rounded-md file:border-0 file:bg-[#173452] file:px-3 file:text-[12px] file:font-bold file:text-white" />
      </label>
      {reading ? <p className="text-[11px] text-slate-400" role="status">Reading the document…</p> : null}
      {file ? (
        <>
          {needsDetails ? <p className="text-[11px] text-slate-400">Check these against the document. Fields read from a PDF may be wrong.</p> : <p className="text-[11px] text-slate-400">Optional details from the document.</p>}
          {field('merchantName', needsDetails ? 'Store or seller *' : 'Store or seller', {placeholder: 'e.g. TechMart Electronics'})}
          {field('purchaseDate', needsDetails ? 'Purchase date *' : 'Purchase date', {type: 'date', max: new Date().toISOString().slice(0, 10)})}
          {field('totalAmount', 'Total paid', {inputMode: 'decimal', placeholder: 'e.g. 169.59'})}
          {field('invoiceNumber', 'Receipt or invoice number')}
          {field('purchaserName', 'Name on the document')}
          {field('deviceIdentifier', 'Serial number or IMEI shown on the document', {placeholder: 'Copy it exactly as printed'})}
        </>
      ) : null}
      {error ? <p role="alert" className="text-[11.5px] font-semibold text-rose-300">{error}</p> : null}
      {result ? (
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-2 text-[11.5px] leading-4" role="status">
          <p className="font-bold text-emerald-300">Uploaded. Status: {result.verificationStatus.replace(/_/g, ' ').toLowerCase()}{typeof result.ownershipScore === 'number' ? ` · ownership score ${result.ownershipScore}` : ''}</p>
          <p className={`mt-1 ${MATCH_TEXT[result.identifierMatch].tone}`}>{MATCH_TEXT[result.identifierMatch].text}</p>
          <p className="mt-1 text-slate-400">A reviewer will check it. The device is verified only after approval.</p>
        </div>
      ) : null}
      <div className="flex justify-end gap-2 pt-0.5">
        <button type="button" onClick={() => { setOpen(false); setResult(null); setFile(null); setValues(EMPTY); setError(''); }} className="h-7 rounded-md border border-[#245078] px-3 text-[12px] font-bold text-slate-200 hover:bg-white/5">{result ? 'Done' : 'Cancel'}</button>
        <button type="submit" disabled={busy || !file} className="h-7 rounded-md bg-cyan-600 px-3 text-[12px] font-bold text-white hover:bg-cyan-500 disabled:opacity-50">{busy ? 'Uploading…' : 'Upload'}</button>
      </div>
    </form>
  );
}

export function OwnershipParityPanel({deviceId}: {deviceId: string}) {
  const {t} = useI18n();
  const [documents, setDocuments] = useState<OwnershipDocument[]>([]);
  const [events, setEvents] = useState<OwnershipEvidenceEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextDocuments, nextEvents] = await Promise.all([
        listOwnershipDocuments(deviceId),
        getOwnershipEvidenceTimeline(deviceId),
      ]);
      setDocuments(nextDocuments);
      setEvents(nextEvents);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('web.ownershipParityPanel.unableToLoadOwnershipRecords'));
    } finally {
      setLoading(false);
    }
  }, [deviceId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function openDocument(documentId: string) {
    try {
      const result = await getOwnershipDocumentDownloadUrl(documentId);
      window.open(result.url, '_blank', 'noopener,noreferrer');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('web.ownershipParityPanel.unableToOpenOwnershipDocument'));
    }
  }

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-white">{t('web.ownershipParityPanel.ownershipRecords')}</h3>
        <button type="button" onClick={() => void load()} className="rounded-lg border border-[#294260] px-3 py-2 text-xs">
          {t('web.advanced.refresh')}
        </button>
      </div>
      <OwnershipUpload deviceId={deviceId} onUploaded={() => void load()} />
      {loading ? <p className="text-xs text-slate-400">{t('web.ownershipParityPanel.loadingOwnershipRecords')}</p> : null}
      {error ? <p className="rounded-lg bg-rose-500/10 p-3 text-xs text-rose-300">{error}</p> : null}
      {!loading && !error && documents.length === 0 ? (
        <p className="text-xs text-slate-400">{t('web.ownershipParityPanel.noOwnershipDocumentsAreAvailable')}</p>
      ) : null}
      {documents.map(document => (
        <article key={document.id} className="rounded-lg border border-[#294260] bg-[#091727] p-3 text-xs">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="font-bold text-white">{pretty(document.documentType)}</p>
              <p className="mt-1 text-slate-400">{document.originalName}</p>
            </div>
            <span className="rounded-full border border-cyan-500/30 px-2 py-1 text-cyan-200">
              {pretty(document.verificationStatus)}
            </span>
          </div>
          <p className="mt-3 text-slate-400">
            {t('web.ownershipParityPanel.extraction')} {pretty(document.extractionStatus)} {t('web.ownershipParityPanel.userConfirmed')} {document.userConfirmed ? t('web.profile.yes') : t('web.profile.no')}
          </p>
          {document.rejectionReason ? <p className="mt-2 text-rose-300">{document.rejectionReason}</p> : null}
          <button type="button" onClick={() => void openDocument(document.id)} className="mt-3 rounded-lg bg-blue-600 px-3 py-2 font-semibold text-white">
            {t('web.ownershipParityPanel.viewDownload')}
          </button>
        </article>
      ))}
      <h3 className="pt-2 text-sm font-bold text-white">{t('web.ownershipParityPanel.ownershipEvidenceTimeline')}</h3>
      {events.length === 0 && !loading ? <p className="text-xs text-slate-400">{t('web.ownershipParityPanel.noEvidenceEventsYet')}</p> : null}
      {events.map(event => (
        <div key={event.id} className="border-l-2 border-cyan-500/40 pl-3 text-xs">
          <p className="font-semibold text-slate-100">{pretty(event.eventType)}</p>
          <p className="mt-1 text-slate-500">{new Date(event.createdAt).toLocaleString()}</p>
        </div>
      ))}
    </section>
  );
}