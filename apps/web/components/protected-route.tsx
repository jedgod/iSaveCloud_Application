'use client';

import {ReactNode, useEffect, useState} from 'react';
import {usePathname, useRouter} from 'next/navigation';
import {sessionStore} from '../lib/auth';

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
    const token = sessionStore.getAccessToken();
    if (!token) {
      const nextPath = pathname || '/dashboard';
      router.replace(`/login?next=${encodeURIComponent(nextPath)}`);
      return;
    }
    setIsAuthorized(true);
  }, [pathname, router]);

  if (!isAuthorized) {
    return null;
  }

  return <>{children}</>;
}
