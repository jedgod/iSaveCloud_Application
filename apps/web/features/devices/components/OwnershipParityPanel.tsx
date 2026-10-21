'use client';

import {useCallback, useEffect, useState} from 'react';
import type {OwnershipDocument, OwnershipEvidenceEvent} from '@isavecloud/shared-contracts';
import {
  getOwnershipDocumentDownloadUrl,
  getOwnershipEvidenceTimeline,
  listOwnershipDocuments,
} from '../services/ownership-documents.api';
import {useI18n} from '@/components/i18n-provider';

function pretty(value: string) {
  return value.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, character => character.toUpperCase());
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