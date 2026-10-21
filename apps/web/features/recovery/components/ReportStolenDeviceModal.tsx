'use client';

import {useState} from 'react';
import type {Device} from '@/features/devices/types/device.types';
import type {
  RecoveryCaseType,
  ReportStolenDeviceInput,
} from '../types/recovery.types';
import {useI18n} from '@/components/i18n-provider';

type ReportStolenDeviceModalProps = {
  open: boolean;
  device: Device | null;
  onOpenChange: (open: boolean) => void;
  onSubmit: (input: ReportStolenDeviceInput) => Promise<void> | void;
};

export function ReportStolenDeviceModal({
  open,
  device,
  onOpenChange,
  onSubmit,
}: ReportStolenDeviceModalProps): React.JSX.Element | null {
  const {t} = useI18n();
  const [type, setType] = useState<RecoveryCaseType>('MISSING');
  const [description, setDescription] = useState('');
  const [policeCaseNo, setPoliceCaseNo] = useState('');
  const [consentLocationTracking, setConsentLocationTracking] = useState(true);
  const [notifyTrustedContacts, setNotifyTrustedContacts] = useState(true);
  const [lockDevice, setLockDevice] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4">
      <div className="w-full max-w-2xl rounded-4xl border border-white/10 bg-slate-950 p-6 text-slate-100 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-300">
              {t('web.reportStolenDeviceModal.lostStolenRecovery')}
            </p>
            <h2 className="mt-2 text-2xl font-black">
              {t('web.reportStolenDeviceModal.reportDeviceMissingOrStolen')}
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-400">
              {t('web.reportStolenDeviceModal.thisWorkflowOnlyUsesConsent')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="rounded-xl border border-white/10 px-3 py-2 text-sm text-slate-300">
            {t('web.advanced.close')}
          </button>
        </div>

        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <label className="space-y-2">
            <span className="text-sm font-semibold text-slate-200">
              {t('web.reportStolenDeviceModal.caseType')}
            </span>
            <select
              value={type}
              onChange={event =>
                setType(event.target.value as RecoveryCaseType)
              }
              className="w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm outline-none">
              <option value="MISSING">{t('web.database.missing')}</option>
              <option value="STOLEN">{t('web.reportMissingModal.stolen')}</option>
            </select>
          </label>

          <label className="space-y-2">
            <span className="text-sm font-semibold text-slate-200">
              {t('web.reportStolenDeviceModal.policeCaseNumber')}
            </span>
            <input
              value={policeCaseNo}
              onChange={event => setPoliceCaseNo(event.target.value)}
              placeholder={t('web.createAccount.optional')}
              className="w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm outline-none"
            />
          </label>
        </div>

        <label className="mt-4 block space-y-2">
          <span className="text-sm font-semibold text-slate-200">
            {t('web.reportStolenDeviceModal.incidentDescription')}
          </span>
          <textarea
            value={description}
            onChange={event => setDescription(event.target.value)}
            rows={4}
            placeholder={t('web.reportStolenDeviceModal.whenAndWhereDidThe')}
            className="w-full rounded-2xl border border-white/10 bg-slate-900 px-4 py-3 text-sm outline-none"
          />
        </label>

        <div className="mt-4 grid gap-3 rounded-3xl border border-white/10 bg-white/5 p-4 text-sm text-slate-300">
          <label className="flex items-center justify-between gap-4">
            <span>{t('web.reportStolenDeviceModal.usePreConsentedLocationTracking')}</span>
            <button
              type="button"
              onClick={() => setConsentLocationTracking(current => !current)}
              className={`relative h-7 w-12 rounded-full transition ${
                consentLocationTracking ? 'bg-cyan-400' : 'bg-slate-700'
              }`}
              aria-label={t('web.reportStolenDeviceModal.usePreConsentedLocationTracking')}>
              <span
                className={`absolute top-1 h-5 w-5 rounded-full bg-white transition ${
                  consentLocationTracking ? 'left-6' : 'left-1'
                }`}
              />
            </button>
          </label>
          <label className="flex items-center justify-between gap-4">
            <span>{t('web.reportStolenDeviceModal.notifyTrustedContactsAndSupport')}</span>
            <button
              type="button"
              onClick={() => setNotifyTrustedContacts(current => !current)}
              className={`relative h-7 w-12 rounded-full transition ${
                notifyTrustedContacts ? 'bg-cyan-400' : 'bg-slate-700'
              }`}
              aria-label={t('web.reportStolenDeviceModal.notifyTrustedContactsAndSupport')}>
              <span
                className={`absolute top-1 h-5 w-5 rounded-full bg-white transition ${
                  notifyTrustedContacts ? 'left-6' : 'left-1'
                }`}
              />
            </button>
          </label>
          <label className="flex items-center justify-between gap-4">
            <span>{t('web.reportStolenDeviceModal.lockTheDeviceAndStart')}</span>
            <button
              type="button"
              onClick={() => setLockDevice(current => !current)}
              className={`relative h-7 w-12 rounded-full transition ${
                lockDevice ? 'bg-cyan-400' : 'bg-slate-700'
              }`}
              aria-label={t('web.reportStolenDeviceModal.lockTheDeviceAndStart')}>
              <span
                className={`absolute top-1 h-5 w-5 rounded-full bg-white transition ${
                  lockDevice ? 'left-6' : 'left-1'
                }`}
              />
            </button>
          </label>
        </div>

        <div className="mt-5 rounded-3xl border border-cyan-300/20 bg-cyan-400/10 p-4 text-sm text-cyan-50">
          <p className="font-semibold">{t('web.reportStolenDeviceModal.safeEvidenceOnly')}</p>
          <p className="mt-2 leading-6">
            {t('web.reportStolenDeviceModal.noHiddenCameraMicrophoneSecret')}
          </p>
        </div>

        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="rounded-xl border border-white/10 px-4 py-2.5 text-sm text-slate-300">
            {t('web.advanced.cancel')}
          </button>
          <button
            type="button"
            disabled={submitting || !device}
            onClick={async () => {
              if (!device) {
                return;
              }
              setSubmitting(true);
              try {
                await onSubmit({
                  type,
                  description,
                  policeCaseNo: policeCaseNo.trim() || undefined,
                  consentLocationTracking,
                  notifyTrustedContacts,
                  lockDevice,
                });
              } finally {
                setSubmitting(false);
              }
            }}
            className="rounded-xl bg-cyan-400 px-4 py-2.5 text-sm font-black text-slate-950 disabled:opacity-60">
            {submitting
              ? t('web.reportStolenDeviceModal.submitting')
              : `Open ${
                  type === 'STOLEN' ? 'stolen' : 'missing'
                } recovery case`}
          </button>
        </div>
      </div>
    </div>
  );
}
