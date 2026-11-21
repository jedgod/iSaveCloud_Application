import './globals.css';
import 'leaflet/dist/leaflet.css';

export const metadata = {
  title: 'iSaveCloud',
  description: 'Secure device recovery, encrypted backup, and cloud protection.',
};

import {Toaster} from 'sonner';
import {PreferencesBootstrap} from '@/components/account/preferences-bootstrap';
import {I18nProvider} from '@/components/i18n-provider';
import StepUpGate from '@/components/StepUpGate';

export default function RootLayout({children}: {children: React.ReactNode}) {
  return (
    <html lang="en">
      <body>
        <I18nProvider>
          <PreferencesBootstrap />
          {children}
          <StepUpGate />
          <Toaster richColors position="top-right" />
        </I18nProvider>
      </body>
    </html>
  );
}
