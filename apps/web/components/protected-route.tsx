'use client';

import {ReactNode, useEffect, useState} from 'react';
import {usePathname, useRouter} from 'next/navigation';

type ProtectedRouteProps = {children: ReactNode};

export function ProtectedRoute({
  children,
}: ProtectedRouteProps): React.JSX.Element {
  const router = useRouter();
  const pathname = usePathname();
  const [session, setSession] = useState<{
    path: string;
    status: 'loading' | 'ready' | 'error';
  }>({path: '', status: 'loading'});
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    const timeout = setTimeout(() => controller.abort(), 12000);

    const checkSession = async () => {
      setSession({path: pathname, status: 'loading'});
      try {
        const response = await fetch('/api/me/entitlements', {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
        });
        if (cancelled) return;
        if (response.ok) {
          setSession({path: pathname, status: 'ready'});
        } else if (response.status === 401) {
          const nextPath = pathname + window.location.search;
          router.replace(`/login?redirectTo=${encodeURIComponent(nextPath)}`);
        } else {
          setSession({path: pathname, status: 'error'});
        }
      } catch {
        if (!cancelled) setSession({path: pathname, status: 'error'});
      } finally {
        clearTimeout(timeout);
      }
    };

    void checkSession();
    return () => {
      cancelled = true;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [pathname, router, attempt]);

  if (session.path === pathname && session.status === 'ready')
    return <>{children}</>;
  const failed = session.path === pathname && session.status === 'error';
  return (
    <main className="grid min-h-screen place-items-center bg-slate-950 p-6 text-white">
      <div className="max-w-md text-center" role={failed ? 'alert' : 'status'}>
        <h1 className="text-xl font-semibold">
          {failed ? 'Unable to load your account' : 'Checking your session…'}
        </h1>
        <p className="mt-3 text-sm text-slate-300">
          {failed
            ? 'Check your connection and try again. Your account data has not changed.'
            : 'Your workspace will be ready shortly.'}
        </p>
        {failed && (
          <button
            type="button"
            onClick={() => setAttempt(value => value + 1)}
            className="mt-6 rounded-lg bg-blue-600 px-5 py-3 font-semibold hover:bg-blue-500">
            Try again
          </button>
        )}
      </div>
    </main>
  );
}
