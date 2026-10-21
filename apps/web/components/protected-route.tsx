'use client';

import {ReactNode, useEffect, useState} from 'react';
import {usePathname, useRouter} from 'next/navigation';

type ProtectedRouteProps = {
  children: ReactNode;
};

export function ProtectedRoute({
  children,
}: ProtectedRouteProps): React.JSX.Element | null {
  const router = useRouter();
  const pathname = usePathname();
  const [isAuthorized, setIsAuthorized] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const checkSession = async () => {
      try {
        const response = await fetch('/api/me/entitlements', {
          credentials: 'same-origin',
          cache: 'no-store',
        });
        if (cancelled) {
          return;
        }
        if (response.ok) {
          setIsAuthorized(true);
          return;
        }
      } catch {
        if (cancelled) {
          return;
        }
      }

      const nextPath = pathname || '/dashboard';
      router.replace(`/login?next=${encodeURIComponent(nextPath)}`);
    };

    void checkSession();

    return () => {
      cancelled = true;
    };
  }, [pathname, router]);

  if (!isAuthorized) {
    return null;
  }

  return <>{children}</>;
}
