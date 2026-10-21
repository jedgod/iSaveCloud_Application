'use client';

import React from 'react';
import {useI18n} from '@/components/i18n-provider';

export default function Placeholder(): React.JSX.Element {
  const {t} = useI18n();
  return <div>{t('web.fileCard.placeholder')}</div>;
}
