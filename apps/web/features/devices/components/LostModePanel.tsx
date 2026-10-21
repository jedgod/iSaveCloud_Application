'use client';

import {Button} from '@/components/ui/button';
import {useI18n} from '@/components/i18n-provider';

type LostModePanelProps = {
  onEnableLostMode: () => Promise<void> | void;
};

export function LostModePanel({onEnableLostMode}: LostModePanelProps) {
  const {t} = useI18n();
  return (
    <section className="rounded-2xl border border-red-900/60 bg-red-950/20 p-4">
      <h3 className="text-sm font-semibold text-red-200">{t('web.deviceListPanel.lostMode')}</h3>
      <p className="mt-2 text-sm text-red-100/90">
        {t('web.lostModePanel.lockDeviceIncreaseTrackingCadence')}
      </p>
      <Button
        className="mt-3"
        variant="secondary"
        onClick={() => void onEnableLostMode()}>
        {t('web.lostModePanel.deviceStolen')}
      </Button>
    </section>
  );
}
