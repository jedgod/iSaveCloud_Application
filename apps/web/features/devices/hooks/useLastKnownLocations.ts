'use client';

import {useCallback, useEffect, useState} from 'react';
import {
  deviceLocationPanelApi,
  type LastKnownLocation,
} from '../services/device-location-panel.api';

/**
 * Last known location of each device. Refreshes by itself every `pollMs` while the tab is visible (and when it becomes visible again);
 * a failed refresh keeps the last good data and flags `error` instead of emptying the map.
 */
export function useLastKnownLocations(pollMs = 15000) {
  const [locations, setLocations] = useState<LastKnownLocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);

  const refresh = useCallback(async (silent = true) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      setLocations(await deviceLocationPanelApi.list());
      setError(false);
      setUpdatedAt(Date.now());
    } catch {
      setError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void refresh(false);
  }, [refresh]);

  useEffect(() => {
    const tick = () => {
      if (!document.hidden) void refresh(true);
    };
    const timer = window.setInterval(tick, pollMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [pollMs, refresh]);

  return {
    locations,
    loading,
    refreshing,
    error,
    updatedAt,
    refresh: () => refresh(true),
  };
}
