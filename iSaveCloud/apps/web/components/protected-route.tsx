'use client';

import React from 'react';

type ProtectedRouteProps = {
  children: React.ReactNode;
};

export function ProtectedRoute({children}: ProtectedRouteProps): React.JSX.Element {
  return <>{children}</>;
}
