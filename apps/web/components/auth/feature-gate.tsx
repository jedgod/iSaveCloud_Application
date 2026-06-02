'use client';

import {useEffect, useState, type ReactNode} from 'react';
import {Button} from '@/components/ui/button';
import {canAccess, getEntitlements} from '@/lib/entitlements';

export function FeatureGate({
  feature,
  children,
}: {
  feature: string;
  children: ReactNode;
}) {
  const [allowed, setAllowed] = useState<boolean | null>(null);

  useEffect(() => {
    getEntitlements()
      .then(data => setAllowed(canAccess(data.features, feature)))
      .catch(() => setAllowed(false));
  }, [feature]);

  if (allowed === null) {
    return (
      <div className="p-6 text-sm font-semibold text-slate-500">
        Checking access...
      </div>
    );
  }

  if (!allowed) {
    return (
      <div className="rounded-lg border border-blue-200 bg-white p-8 text-[#000b2f] shadow-sm">
        <h2 className="text-2xl font-black">Upgrade Required</h2>
        <p className="mt-2 text-sm font-semibold text-[#001344]">
          This feature is not included in your current plan.
        </p>
        <Button
          asChild
          className="mt-6 bg-blue-700 text-white hover:bg-blue-800">
          <a href="/billing">Upgrade Plan</a>
        </Button>
      </div>
    );
  }

  return <>{children}</>;
}
