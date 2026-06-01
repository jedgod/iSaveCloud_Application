'use client';

import { useEffect, useState } from 'react';
import {
  deviceLocationPanelApi,
  type LastKnownLocation,
} from '../services/device-location-panel.api';

export function useLastKnownLocations() {
  const [locations, setLocations] = useState<LastKnownLocation[]>([]);
  const [loading, setLoading] = useState(true);

  async function refresh() {
    setLoading(true);
    try {
      setLocations(await deviceLocationPanelApi.list());
    } catch {
      setLocations([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  return {
    locations,
    loading,
    refresh,
  };
}
