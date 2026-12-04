'use client';

/*
 * Ownership document review queue, shared by the Staff and Admin panels. Reviewers see what was uploaded for which device, what the server could check for them (does the serial
 * number / IMEI written on the document match the one on record; is the name the account's), can open the file (every view is recorded), and decide: approve, reject or ask for more.
 * The decision is PATCH /ownership-documents/:id/review. Approving evidence that scores high enough is what makes the device "verified" for backups, transfer and wipe.
 * Authorization is enforced by the API (administrator, or staff with the security permission; nobody reviews their own document).
 */
import {useCallback, useEffect, useState, type CSSProperties} from 'react';
import {liveRequest} from '@/lib/live-api-client';

type Doc = {
  id: string;
  status: string;
  documentType: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  ownershipScore: number | null;
  extractionStatus: string;
  fraudFlags: string[];
  createdAt: string;
  reviewedAt: string | null;
  rejectionReason: string | null;
  owner: {name: string | null; email: string};
  device: {id: string; name: string; model: string | null; trustStatus: string | null; identifiersOnRecord: number};
  details: {merchantName: string; purchaseDate: string; totalAmount: string; invoiceNumber: string; purchaserName: string; currency: string};
  checks: {identifierMatch: 'MATCH' | 'NO_MATCH' | 'NOT_PROVIDED' | 'NOTHING_ON_RECORD'; nameMatch: 'MATCH' | 'DIFFERENT' | 'NOT_PROVIDED'};
  canReview: boolean;
};

const TABS: Array<[string, string]> = [['PENDING_REVIEW', 'Pending review'], ['NEEDS_MORE_INFORMATION', 'Needs more information'], ['VERIFIED', 'Verified'], ['REJECTED', 'Rejected']];
const pretty = (value: string) => value.replace(/_/g, ' ').toLowerCase().replace(/^./, c => c.toUpperCase());
const size = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

const card: CSSProperties = {border: '1px solid #dbe4f0', borderRadius: 12, padding: 18, background: '#fff', boxShadow: '0 1px 2px rgba(15,23,42,0.05)', marginBottom: 14, color: '#15223a'};
const chip = (tone: 'good' | 'warn' | 'bad' | 'idle'): CSSProperties => ({
  display: 'inline-block', borderRadius: 999, padding: '2px 9px', fontSize: 12, fontWeight: 600, margin: '0 6px 6px 0',
  border: `1px solid ${{good: '#86d9a6', warn: '#f2c779', bad: '#f1a1a1', idle: '#cbd5e1'}[tone]}`,
  background: {good: '#ecfdf3', warn: '#fffaeb', bad: '#fef3f2', idle: '#f1f5f9'}[tone],
  color: {good: '#067647', warn: '#93370d', bad: '#b42318', idle: '#475467'}[tone],
});
const button = (kind: 'primary' | 'danger' | 'plain'): CSSProperties => ({
  borderRadius: 8, padding: '7px 14px', fontSize: 13, fontWeight: 700, cursor: 'pointer', marginRight: 8,
  border: kind === 'plain' ? '1px solid #c7d3e3' : 'none', color: kind === 'plain' ? '#1d3557' : '#fff',
  background: kind === 'primary' ? '#16a34a' : kind === 'danger' ? '#dc2626' : '#fff',
});

export default function OwnershipReviewQueue() {
  const [status, setStatus] = useState('PENDING_REVIEW');
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [pending, setPending] = useState<{id: string; decision: 'REJECT' | 'REQUEST_MORE_INFORMATION' | 'APPROVE'; reason: string} | null>(null);

  const load = useCallback(async () => {
    setError('');
    setDocs(null);
    try {
      setDocs((await liveRequest<{documents: Doc[]}>(`/staff/ownership-reviews?status=${status}`)).documents);
    } catch (cause) {
      const raw = cause instanceof Error ? cause.message : 'Could not load the queue.';
      let message = raw;
      try { message = JSON.parse(raw).error || raw; } catch { /* plain text */ }
      setError(/permission|forbidden|403/i.test(message) ? 'You need administrator access, or the staff security permission, to review ownership documents.' : message);
      setDocs([]);
    }
  }, [status]);
  useEffect(() => { void load(); }, [load]);

  async function decide() {
    if (!pending) return;
    if (pending.decision !== 'APPROVE' && !pending.reason.trim()) return setError('Write the reason first. The owner will see it.');
    setBusy(pending.id);
    setError('');
    try {
      await liveRequest(`/ownership-documents/${encodeURIComponent(pending.id)}/review`, {method: 'PATCH', body: JSON.stringify({decision: pending.decision, reason: pending.reason.trim()})});
      setPending(null);
      await load();
    } catch (cause) {
      const raw = cause instanceof Error ? cause.message : 'The decision was rejected.';
      try { setError(JSON.parse(raw).error || raw); } catch { setError(raw); }
    } finally {
      setBusy('');
    }
  }

  return (
    <div>
      <h1 style={{margin: 0, fontSize: 28, fontWeight: 800, color: '#0f1f3d'}}>Ownership Document Reviews</h1>
      <p style={{margin: '6px 0 0', maxWidth: 900, color: '#52627a', lineHeight: 1.5}}>Check what the owner uploaded against the device. Approving evidence that scores 70 or more verifies the device; rejecting or asking for more needs a reason the owner can read. Every decision and every file view is recorded.</p>
      <div role="tablist" style={{display: 'flex', gap: 8, margin: '12px 0', flexWrap: 'wrap'}}>
        {TABS.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={key === status} onClick={() => setStatus(key)} style={{...button('plain'), background: key === status ? '#0866e8' : '#fff', color: key === status ? '#fff' : '#1d3557', borderColor: key === status ? '#0866e8' : '#c7d3e3'}}>{label}</button>
        ))}
      </div>
      {error ? <p role="alert" style={{color: '#b42318', fontWeight: 600}}>{error}</p> : null}
      {docs === null ? <p role="status" style={{color: '#52627a'}}>Loading…</p> : null}
      {docs && !docs.length && !error ? <p style={{color: '#52627a'}}>No documents in “{pretty(status)}”.</p> : null}
      {(docs || []).map(doc => {
        const idCheck = {
          MATCH: ['The serial number / IMEI on the document matches this device', 'good'],
          NO_MATCH: ['The serial number / IMEI on the document does NOT match this device', 'bad'],
          NOT_PROVIDED: ['No serial number / IMEI was entered from the document', 'warn'],
          NOTHING_ON_RECORD: ['The device has no serial number / IMEI recorded to compare with', 'warn'],
        }[doc.checks.identifierMatch] as [string, 'good' | 'warn' | 'bad'];
        const nameCheck = {MATCH: ['Name on the document matches the account', 'good'], DIFFERENT: ['Name on the document is different from the account name', 'warn'], NOT_PROVIDED: ['No name entered from the document', 'idle']}[doc.checks.nameMatch] as [string, 'good' | 'warn' | 'idle'];
        const active = pending?.id === doc.id;
        return (
          <article key={doc.id} style={card} aria-label={`${pretty(doc.documentType)} for ${doc.device.name}`}>
            <div style={{display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap'}}>
              <div>
                <strong>{pretty(doc.documentType)}</strong> · {doc.fileName} · {size(doc.sizeBytes)}
                <div style={{fontSize: 13, color: '#52627a'}}>Uploaded {new Date(doc.createdAt).toLocaleString()} by {doc.owner.name || 'the owner'} ({doc.owner.email})</div>
                <div style={{fontSize: 13, color: '#52627a'}}>Device: {doc.device.name}{doc.device.model ? ` · ${doc.device.model}` : ''} · trust: {pretty(doc.device.trustStatus || 'unknown')}</div>
              </div>
              <div style={{textAlign: 'right'}}>
                <span style={chip(typeof doc.ownershipScore === 'number' && doc.ownershipScore >= 70 ? 'good' : 'warn')}>Score {doc.ownershipScore ?? '—'}</span>
                <span style={chip('idle')}>{pretty(doc.status)}</span>
              </div>
            </div>
            <dl style={{display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '6px 18px', margin: '10px 0', fontSize: 13}}>
              {([['Store', doc.details.merchantName], ['Purchase date', doc.details.purchaseDate], ['Total', doc.details.totalAmount && `${doc.details.currency ? `${doc.details.currency} ` : ''}${doc.details.totalAmount}`], ['Receipt / invoice no.', doc.details.invoiceNumber], ['Name on document', doc.details.purchaserName]] as Array<[string, string]>).map(([label, value]) => (
                <div key={label}><dt style={{color: '#52627a'}}>{label}</dt><dd style={{margin: 0, fontWeight: 600, color: '#0f1f3d'}}>{value || '—'}</dd></div>
              ))}
            </dl>
            <div>
              <span style={chip(idCheck[1])}>{idCheck[0]}</span>
              <span style={chip(nameCheck[1])}>{nameCheck[0]}</span>
              {doc.extractionStatus === 'FAILED' ? <span style={chip('idle')}>File text could not be read: the fields were typed by the owner</span> : null}
              {doc.fraudFlags.map(flag => <span key={flag} style={chip('bad')}>{pretty(flag)}</span>)}
            </div>
            {doc.rejectionReason ? <p style={{fontSize: 13, color: '#93370d'}}>Reason given: {doc.rejectionReason}</p> : null}
            <div style={{marginTop: 8}}>
              <a href={`/api/staff/ownership-reviews/${encodeURIComponent(doc.id)}/file`} target="_blank" rel="noreferrer" style={{...button('plain'), display: 'inline-block', textDecoration: 'none'}}>View file</a>
              {doc.status === 'PENDING_REVIEW' || doc.status === 'NEEDS_MORE_INFORMATION' ? (
                doc.canReview ? (
                  <>
                    <button type="button" style={button('primary')} disabled={busy === doc.id} onClick={() => setPending({id: doc.id, decision: 'APPROVE', reason: ''})}>Approve</button>
                    <button type="button" style={button('danger')} disabled={busy === doc.id} onClick={() => setPending({id: doc.id, decision: 'REJECT', reason: ''})}>Reject</button>
                    <button type="button" style={button('plain')} disabled={busy === doc.id} onClick={() => setPending({id: doc.id, decision: 'REQUEST_MORE_INFORMATION', reason: ''})}>Ask for more information</button>
                  </>
                ) : <span style={{fontSize: 13, color: '#93370d'}}>You uploaded this document, so another reviewer must decide.</span>
              ) : null}
            </div>
            {active && pending ? (
              <div style={{marginTop: 10, padding: 10, border: '1px solid #dbe4f0', borderRadius: 8, background: '#f8fafc', color: '#15223a'}}>
                <strong>{pending.decision === 'APPROVE' ? 'Approve this document?' : pending.decision === 'REJECT' ? 'Reject this document' : 'Ask the owner for more information'}</strong>
                {pending.decision === 'APPROVE' ? (
                  <p style={{fontSize: 13}}>{(doc.ownershipScore ?? 0) >= 70 ? 'The score is high enough, so approving will mark this device verified.' : 'The score is below 70, so approving will record the decision but the device will not become verified.'}</p>
                ) : (
                  <textarea aria-label="Reason" value={pending.reason} onChange={event => setPending({...pending, reason: event.target.value})} rows={3} maxLength={500} placeholder="Reason (the owner can read this)" style={{display: 'block', width: '100%', margin: '8px 0', borderRadius: 6, padding: 8, background: '#fff', color: '#15223a', border: '1px solid #c7d3e3'}} />
                )}
                <button type="button" style={button(pending.decision === 'REJECT' ? 'danger' : 'primary')} disabled={busy === doc.id} onClick={() => void decide()}>{busy === doc.id ? 'Saving…' : 'Confirm'}</button>
                <button type="button" style={button('plain')} onClick={() => { setPending(null); setError(''); }}>Cancel</button>
              </div>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}
