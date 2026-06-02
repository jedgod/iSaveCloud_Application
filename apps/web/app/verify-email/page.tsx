'use client';

import {Suspense, useEffect, useState} from 'react';
import {useRouter, useSearchParams} from 'next/navigation';
import {ShieldCheck} from 'lucide-react';
import {verifyEmail} from '@/lib/auth-api';

function VerifyEmailPageContent() {
  const router = useRouter();
  const params = useSearchParams();
  const token = params.get('token') || '';
  const [message, setMessage] = useState('Verifying your email...');
  const [ok, setOk] = useState(false);

  useEffect(() => {
    if (!token) {
      setMessage('Verification token is missing.');
      return;
    }

    verifyEmail(token)
      .then(result => {
        setOk(true);
        setMessage(result.message || 'Email verified. You can now log in.');
      })
      .catch(error => {
        setOk(false);
        setMessage(
          error instanceof Error ? error.message : 'Email verification failed.',
        );
      });
  }, [token]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f4f8ff] p-6 text-[#000b2f]">
      <section className="w-full max-w-lg rounded-lg border border-blue-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-blue-600 text-white">
          <ShieldCheck className="h-7 w-7" />
        </div>
        <h1 className="mt-5 text-2xl font-black">Email Verification</h1>
        <p className="mt-3 text-sm font-semibold text-[#001344]">{message}</p>
        <button
          type="button"
          onClick={() => router.push(ok ? '/login' : '/register')}
          className="mt-6 rounded-md bg-blue-700 px-5 py-3 text-sm font-black text-white hover:bg-blue-800">
          {ok ? 'Go to Login' : 'Back to Registration'}
        </button>
      </section>
    </main>
  );
}

export default function VerifyEmailPage() {
  return (
    <Suspense fallback={null}>
      <VerifyEmailPageContent />
    </Suspense>
  );
}
