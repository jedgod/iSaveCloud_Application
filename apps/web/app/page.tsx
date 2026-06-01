
//apps/web/app/page.tsx
import React from 'react';
import { APP_NAME } from '@isavecloud/shared';
import { createCardTitle } from '@isavecloud/ui';

export default function Placeholder(): React.JSX.Element {
  return <div>{createCardTitle(APP_NAME, 'Web Dashboard')}</div>;
}

