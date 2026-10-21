import {Suspense} from 'react';
import {PasswordRecoveryForm} from '@/components/auth/password-recovery-form';

export const metadata = {
  title: 'Reset your password | iSaveCloud',
  robots: {index: false, follow: false},
};
export default function ForgotPassword() {
  return (
    <Suspense
      fallback={
        <main className="min-h-dvh bg-slate-950 p-8 text-white" role="status">
          Loading password recovery…
        </main>
      }>
      <PasswordRecoveryForm mode="request" />
    </Suspense>
  );
}
