import {Suspense} from 'react';
import {PasswordRecoveryForm} from '@/components/auth/password-recovery-form';

export const metadata = {
  title: 'Choose a new password | iSaveCloud',
  referrer: 'no-referrer',
  robots: {index: false, follow: false},
};
export default function ResetPassword() {
  return (
    <Suspense
      fallback={
        <main className="min-h-dvh bg-slate-950 p-8 text-white" role="status">
          Loading password recovery…
        </main>
      }>
      <PasswordRecoveryForm mode="reset" />
    </Suspense>
  );
}
