import {useState} from 'react';
import {apiRequest} from '../../services/api';
import type {AuthSession} from '../auth/types';
import {getDashboardSummary, type DashboardSummary} from './dashboard.service';
import {usePolling} from './usePolling';

/** The signed-in dashboard's server data (plan/entitlements and summary), refreshed while the app is in view, with an honest "not live" flag when the server cannot be reached. */
export function useDashboardData(session: AuthSession) {
  const [entitlements, setEntitlements] = useState<any>(null);
  const [dashboardSummary, setDashboardSummary] = useState<DashboardSummary | null>(null);

  // The plan on the server can change after sign-in (an upgrade on the website), so ask again regularly instead of trusting the sign-in snapshot.
  const plan = usePolling(async () => { setEntitlements(await apiRequest('/me/entitlements', {token: session.accessToken})); }, 30000, [session.accessToken]);
  const summary = usePolling(async () => { setDashboardSummary(await getDashboardSummary(session.accessToken)); }, 30000, [session.accessToken]);

  return {entitlements, dashboardSummary, stale: plan.stale || summary.stale, lastOkAt: summary.lastOkAt ?? plan.lastOkAt};
}
