'use client';

import type {DeviceRegistrationMetadata} from '@isavecloud/shared-contracts';
import {useI18n} from '@/components/i18n-provider';

function display(value: string | number | null | undefined) {
  return value == null || value === '' ? 'Unavailable' : String(value);
}

export function RegistrationMetadataPanel({
  metadata,
}: {
  metadata?: DeviceRegistrationMetadata | null;
}) {
  const {t} = useI18n();
  if (!metadata) {
    return <p className="text-xs text-slate-400">{t('web.registrationMetadataPanel.noRegistrationMetadataIsAvailable')}</p>;
  }

  const rows = [
    ['Registration', metadata.registrationStatus.replace(/_/g, ' ')],
    ['Ownership score', metadata.ownershipScore == null ? 'Unavailable' : `${metadata.ownershipScore}%`],
    ['Ownership type', display(metadata.ownershipType)],
    ['Purchase date', display(metadata.purchaseDate)],
    ['Purchase country', display(metadata.purchaseCountry)],
    ['Carrier', display(metadata.carrier)],
    ['Color', display(metadata.deviceColor)],
    ['Capacity', display(metadata.purchasedCapacity)],
    ['Serial number', display(metadata.serialNumberMasked)],
    ['IMEI 1', display(metadata.imei1Masked)],
    ['IMEI 2', display(metadata.imei2Masked)],
    ['EID', display(metadata.eidMasked)],
    ['ICCID', display(metadata.iccidMasked)],
  ];

  return (
    <section>
      <h3 className="mb-3 text-sm font-bold text-white">{t('web.registrationMetadataPanel.registrationDetails')}</h3>
      <dl className="grid grid-cols-2 gap-3 text-xs">
        {rows.map(([label, value]) => (
          <div key={label} className="rounded-lg bg-[#091727] p-3">
            <dt className="text-slate-500">{label}</dt>
            <dd className="mt-1 break-words font-semibold text-slate-100">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}