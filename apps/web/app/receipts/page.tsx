'use client';

import React, {useCallback, useEffect, useRef, useState} from 'react';
import Link from 'next/link';
import {FileText, Link2, RefreshCw, ShieldCheck, Trash2, Upload} from 'lucide-react';
import {AppShell} from '../../components/app-shell';
import {liveRequest} from '@/lib/live-api-client';
import {useI18n} from '@/components/i18n-provider';
import {
  RECEIPT_ACCEPT, RECEIPT_MAX_BYTES, type Receipt, type ReceiptDetail, type ReceiptReviewInput,
  deleteReceipt, dismissReceiptDuplicate, getReceipt, getReceiptQuota, linkReceiptToDevice, listReceipts, receiptErrorMessage, receiptFileUrl, reviewReceipt, uploadReceipt,
} from '@/features/receipts/receipts.api';

/**
 * Smart Receipt Vault. Upload -> private storage -> malware scan -> text reading -> the owner reviews and confirms every field ->
 * optional link to one of the owner's devices. Machine-read values are shown as suggestions; nothing here proves ownership or
 * authenticity, and linking a receipt never changes a device's ownership.
 */

type ApiDevice = {id: string; name: string};
const PROCESSING = new Set(['QUARANTINED', 'SCANNING', 'PROCESSING']);
const STATUS_TEXT: Record<string, string> = {
  QUARANTINED: 'Security scan pending', SCANNING: 'Scanning', PROCESSING: 'Reading details', NEEDS_REVIEW: 'Needs your review',
  REVIEWED: 'Reviewed', LINKED: 'Linked to a device', REJECTED_MALWARE: 'Rejected: unsafe file', FAILED: 'Processing failed',
};
const FIELDS: Array<[keyof ReceiptReviewInput, string, string]> = [
  ['merchantName', 'Merchant', 'text'], ['purchaseDate', 'Purchase date', 'date'], ['totalAmount', 'Total', 'text'], ['currency', 'Currency (e.g. USD)', 'text'],
  ['subtotal', 'Subtotal', 'text'], ['tax', 'Tax', 'text'], ['invoiceNumber', 'Receipt / invoice number', 'text'], ['paymentLast4', 'Card last 4 digits', 'text'],
  ['warrantyUntil', 'Warranty until', 'date'], ['returnUntil', 'Return by', 'date'], ['notes', 'Notes', 'text'],
];

function initialForm(detail: ReceiptDetail): Record<string, string> {
  const source = detail.userConfirmedAt ? detail.confirmed : detail.suggested;
  const form: Record<string, string> = {};
  for (const [key] of FIELDS) form[key] = source[key as keyof typeof source] == null ? '' : String(source[key as keyof typeof source]);
  form.warrantyUntil = detail.warrantyUntil || '';
  form.returnUntil = detail.returnUntil || '';
  return form;
}

export default function ReceiptsPage() {
  const {tx} = useI18n();
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [devices, setDevices] = useState<ApiDevice[]>([]);
  const [quota, setQuota] = useState<{limit: number | null; used: number} | null>(null);
  const [selected, setSelected] = useState<ReceiptDetail | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [linkTo, setLinkTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{kind: 'ok' | 'error'; text: string} | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const [list, q, deviceList] = await Promise.all([listReceipts(), getReceiptQuota().catch(() => null), liveRequest<ApiDevice[]>('/devices').catch(() => [])]);
      setReceipts(list.receipts);
      setQuota(q);
      setDevices(Array.isArray(deviceList) ? deviceList : []);
    } catch (error) {
      setMessage({kind: 'error', text: receiptErrorMessage(error)});
    }
  }, []);

  const open = useCallback(async (id: string) => {
    try {
      const detail = await getReceipt(id);
      setSelected(detail);
      setForm(initialForm(detail));
      setLinkTo(detail.deviceId || detail.suggestedDevices[0]?.deviceId || '');
    } catch (error) {
      setMessage({kind: 'error', text: receiptErrorMessage(error)});
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  // While anything is still being scanned or read, refresh every few seconds.
  useEffect(() => {
    if (!receipts.some((r) => PROCESSING.has(r.status))) return undefined;
    const timer = setInterval(() => {
      void load();
      if (selected && PROCESSING.has(selected.status)) void open(selected.id);
    }, 4000);
    return () => clearInterval(timer);
  }, [receipts, selected, load, open]);

  async function run(action: () => Promise<unknown>, success: string, reopen = true) {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      setMessage({kind: 'ok', text: tx(success)});
      await load();
      if (reopen && selected) await open(selected.id);
    } catch (error) {
      setMessage({kind: 'error', text: receiptErrorMessage(error)});
    } finally {
      setBusy(false);
    }
  }

  function onFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > RECEIPT_MAX_BYTES) { setMessage({kind: 'error', text: tx('Receipt must be 15 MB or smaller.')}); return; }
    void run(async () => { const res = await uploadReceipt(file); await open(res.receiptId); }, 'Receipt stored privately. It is being checked for malware before its details are read.');
  }

  function submitReview(event: React.FormEvent) {
    event.preventDefault();
    if (!selected) return;
    const input: Record<string, string | null> = {};
    for (const [key, value] of Object.entries(form)) input[key] = value.trim() === '' ? null : value.trim();
    void run(() => reviewReceipt(selected.id, input as ReceiptReviewInput), 'Receipt details confirmed.');
  }

  const deviceName = (id: string | null) => devices.find((d) => d.id === id)?.name || id || '';
  const selectedReady = selected && ['NEEDS_REVIEW', 'REVIEWED', 'LINKED'].includes(selected.status);

  return (
    <AppShell backgroundClassName="bg-slate-950 text-white" contentClassName="mx-auto flex max-w-7xl flex-col gap-5 p-4 md:p-8">
      <header className="flex flex-col justify-between gap-3 rounded-3xl border border-white/10 bg-linear-to-br from-emerald-950 via-slate-900 to-sky-950 p-6 md:flex-row md:items-center">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-200">{tx('Private, encrypted, malware-scanned')}</p>
          <h1 className="mt-2 text-3xl font-black">{tx('Receipt Vault')}</h1>
          <p className="mt-2 max-w-3xl text-sm text-slate-300">
            {tx('Keep proof of purchase for your devices. Details read from a receipt are suggestions until you confirm them. A receipt is supporting evidence: it does not by itself prove ownership.')}
          </p>
        </div>
        <div className="flex flex-col items-start gap-2 md:items-end">
          <input ref={fileInput} type="file" accept={RECEIPT_ACCEPT} className="hidden" onChange={onFile} data-testid="receipt-file-input" />
          <button type="button" disabled={busy} onClick={() => fileInput.current?.click()} className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-bold text-slate-950 disabled:opacity-50">
            <Upload size={16} /> {tx('Upload receipt')}
          </button>
          {quota ? <span className="text-xs text-slate-400">{quota.limit == null ? `${quota.used} ${tx('uploads this month')}` : `${quota.used} / ${quota.limit} ${tx('uploads this month')}`}</span> : null}
          <Link href="/vault" className="text-xs text-slate-400 underline">{tx('Back to Secure Vault')}</Link>
        </div>
      </header>

      {message ? (
        <p role="status" className={`rounded-xl border px-4 py-2 text-sm ${message.kind === 'ok' ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100' : 'border-red-500/30 bg-red-500/10 text-red-200'}`}>{message.text}</p>
      ) : null}

      <section className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_420px]">
        <div className="rounded-2xl border border-white/10 bg-white/4 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-black">{tx('Receipts')}</h2>
            <button type="button" onClick={() => void load()} className="inline-flex items-center gap-1 text-xs text-slate-400"><RefreshCw size={12} /> {tx('Refresh')}</button>
          </div>
          {receipts.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-400">{tx('No receipts yet. Upload a PDF or a photo of a receipt.')}</p>
          ) : (
            <ul className="divide-y divide-white/5">
              {receipts.map((r) => {
                const shown = r.userConfirmedAt ? r.confirmed : r.suggested;
                return (
                  <li key={r.id}>
                    <button type="button" onClick={() => void open(r.id)} className={`flex w-full items-center gap-3 px-2 py-3 text-left hover:bg-white/5 ${selected?.id === r.id ? 'bg-white/5' : ''}`}>
                      <FileText size={18} className="shrink-0 text-slate-400" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-bold">{shown.merchantName || r.fileName}</span>
                        <span className="block text-xs text-slate-400">
                          {[shown.purchaseDate, shown.totalAmount != null ? `${shown.currency || ''} ${shown.totalAmount}`.trim() : null, r.deviceId ? deviceName(r.deviceId) : null].filter(Boolean).join(' · ') || new Date(r.createdAt).toLocaleDateString()}
                        </span>
                      </span>
                      {r.possibleDuplicate && !r.duplicateReviewed ? <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] text-amber-200">{tx('Possible duplicate')}</span> : null}
                      <span className="shrink-0 text-xs text-slate-300">{tx(STATUS_TEXT[r.status] || r.status)}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <aside className="rounded-2xl border border-white/10 bg-white/4 p-4" aria-live="polite">
          {!selected ? (
            <p className="py-10 text-center text-sm text-slate-400">{tx('Select a receipt to review it.')}</p>
          ) : (
            <div className="space-y-4">
              <div>
                <h2 className="truncate text-lg font-black">{selected.fileName}</h2>
                <p className="text-xs text-slate-400">{tx(STATUS_TEXT[selected.status] || selected.status)} · {tx('Scan')}: {selected.scanStatus === 'NOT_SCANNED' ? tx('not scanned (development)') : selected.scanStatus.toLowerCase()}</p>
              </div>

              {PROCESSING.has(selected.status) ? <p className="text-sm text-slate-300">{tx('This receipt is being checked for malware. Its details appear here when that is done.')}</p> : null}
              {selected.status === 'REJECTED_MALWARE' ? <p className="text-sm text-red-200">{tx('This file failed the security scan and was removed. Upload a clean copy.')}</p> : null}

              {selected.analysis ? (
                <div className="rounded-xl border border-white/10 p-3 text-xs">
                  <p className="mb-1 flex items-center gap-1 font-bold"><ShieldCheck size={14} /> {tx('Automatic checks')}</p>
                  {selected.analysis.findings.length === 0 ? <p className="text-slate-300">{tx('No issues found in the checks below.')}</p> : (
                    <ul className="list-disc space-y-1 pl-4 text-amber-100">{selected.analysis.findings.map((f, i) => <li key={i}>{f.explanation}</li>)}</ul>
                  )}
                  <ul className="mt-2 space-y-0.5 text-slate-500">{selected.analysis.limitations.map((l, i) => <li key={i}>{l}</li>)}</ul>
                </div>
              ) : null}

              {selected.possibleDuplicate && !selected.duplicateReviewed ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-100">
                  <span>{tx('Another receipt in your vault has the same merchant, date, total and number.')}</span>
                  <button type="button" disabled={busy} onClick={() => void run(() => dismissReceiptDuplicate(selected.id), 'Duplicate suggestion dismissed.')} className="shrink-0 underline">{tx('Not a duplicate')}</button>
                </div>
              ) : null}

              {selectedReady ? (
                <form onSubmit={submitReview} className="space-y-2">
                  <p className="text-xs text-slate-400">{selected.userConfirmedAt ? tx('Confirmed details. Edit and save to correct them.') : tx('Suggested details. Check every field, correct anything wrong, then confirm.')}</p>
                  <div className="grid grid-cols-2 gap-2">
                    {FIELDS.map(([key, label, type]) => (
                      <label key={key} className={`text-[11px] text-slate-400 ${key === 'notes' || key === 'merchantName' ? 'col-span-2' : ''}`}>
                        {tx(label)}
                        <input type={type} value={form[key] || ''} onChange={(e) => setForm({...form, [key]: e.target.value})}
                          className="mt-0.5 w-full rounded-lg border border-white/10 bg-slate-900 px-2 py-1.5 text-sm text-white" />
                      </label>
                    ))}
                  </div>
                  <button type="submit" disabled={busy} className="w-full rounded-xl bg-emerald-500 py-2 text-sm font-bold text-slate-950 disabled:opacity-50">{tx('Confirm details')}</button>
                </form>
              ) : null}

              {selected.identifiersFound.length ? (
                <p className="text-xs text-slate-400">{tx('Identifiers on this receipt')}: {selected.identifiersFound.map((i) => `${i.type} ${i.masked}`).join(', ')}</p>
              ) : null}

              {selected.userConfirmedAt && devices.length ? (
                <div className="space-y-2 rounded-xl border border-white/10 p-3">
                  <p className="flex items-center gap-1 text-xs font-bold"><Link2 size={14} /> {tx('Attach to a device')}</p>
                  <select value={linkTo} onChange={(e) => setLinkTo(e.target.value)} className="w-full rounded-lg border border-white/10 bg-slate-900 px-2 py-1.5 text-sm">
                    <option value="">{tx('Choose a device')}</option>
                    {devices.map((d) => (
                      <option key={d.id} value={d.id}>{d.name}{selected.suggestedDevices.some((s) => s.deviceId === d.id) ? ` (${tx('IMEI matches')})` : ''}</option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500">{tx('Attaching stores this receipt as evidence for the device. It does not change who owns the device.')}</p>
                  <button type="button" disabled={busy || !linkTo || linkTo === selected.deviceId} onClick={() => void run(() => linkReceiptToDevice(selected.id, linkTo), 'Receipt attached to the device.')}
                    className="w-full rounded-xl border border-white/20 py-1.5 text-sm disabled:opacity-40">{tx('Attach')}</button>
                </div>
              ) : null}

              <div className="flex items-center justify-between border-t border-white/10 pt-3 text-xs">
                {['CLEAN', 'NOT_SCANNED'].includes(selected.scanStatus) ? <a href={receiptFileUrl(selected.id)} className="underline">{tx('Download original')}</a> : <span />}
                <button type="button" disabled={busy} onClick={() => { if (window.confirm(tx('Delete this receipt? The file is removed; the audit record is kept.'))) void run(async () => { await deleteReceipt(selected.id); setSelected(null); }, 'Receipt deleted.', false); }}
                  className="inline-flex items-center gap-1 text-red-300"><Trash2 size={12} /> {tx('Delete')}</button>
              </div>
              {selected.timeline.length ? (
                <details className="text-xs text-slate-500"><summary>{tx('History')}</summary>
                  <ul className="mt-1 space-y-0.5">{selected.timeline.map((e, i) => <li key={i}>{new Date(e.at).toLocaleString()} · {e.action.replace(/^RECEIPT_/, '').replace(/_/g, ' ').toLowerCase()}</li>)}</ul>
                </details>
              ) : null}
            </div>
          )}
        </aside>
      </section>
    </AppShell>
  );
}
