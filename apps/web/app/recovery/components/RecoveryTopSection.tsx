'use client';

import React, {useEffect, useMemo, useRef, useState} from 'react';
import {CheckCircle2, Smartphone} from 'lucide-react';
import {toast} from 'sonner';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import {recoveryApi} from '@/features/recovery/services/recovery.api';
import {downloadPoliceReport} from '@/lib/police-report-api';
import {useI18n} from '@/components/i18n-provider';
import {DeviceImage} from '@/components/device-image';
import {drawRegistrationMarkers, loadRegistrationMarkers} from '@/lib/registration-markers';
import {accuracyMeters, freshnessOf, isValidCoordinate, OSM_ATTRIBUTION, OSM_TILE_URL} from '@/lib/map-utils';

type WorkflowStep = {title: string; status: string; state: 'done' | 'active' | 'pending'};

// Every step comes from the case itself (status, evidence, location reports); nothing here is a fixed label.
function buildWorkflow(activeCase: any, locationCount: number, lastLocationAt?: string): WorkflowStep[] {
  if (!activeCase) {
    return ['Case reported', 'Lost mode enabled', 'Tracking active', 'Evidence package', 'Recovery confirmation'].map(title => ({title, status: 'No active case', state: 'pending' as const}));
  }
  const status = String(activeCase.status || '').toUpperCase();
  const evidence: any[] = Array.isArray(activeCase.evidence) ? activeCase.evidence : [];
  const has = (type: string) => evidence.some(item => item.type === type);
  const closed = status === 'RECOVERED' || status === 'CLOSED';
  const lostActive = status === 'LOST_MODE_ACTIVE' || status === 'LOCKED';
  const lostEver = lostActive || has('LOST_MODE_QUEUED') || has('LOST_MODE_ACTIVATED');
  const short = (value?: string) => (value ? new Date(value).toLocaleString([], {month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'}) : '');
  const steps: WorkflowStep[] = [
    {title: 'Case reported', status: short(activeCase.openedAt) || 'Completed', state: 'done'},
    {title: 'Lost mode enabled', status: lostActive ? 'Active' : lostEver ? 'Stopped' : 'Not enabled', state: lostActive ? 'done' : lostEver ? 'done' : 'pending'},
    {
      title: 'Tracking active',
      status: locationCount ? `${locationCount} report${locationCount === 1 ? '' : 's'}${lastLocationAt ? ` · ${short(lastLocationAt)}` : ''}` : lostActive ? 'Waiting for device' : 'No location reports',
      state: closed ? (locationCount ? 'done' : 'pending') : lostActive ? 'active' : locationCount ? 'done' : 'pending',
    },
    {
      title: 'Evidence package',
      status: activeCase.policeReportReady ? 'Police report ready' : evidence.length ? `${evidence.length} item${evidence.length === 1 ? '' : 's'} collected` : 'Nothing collected',
      state: activeCase.policeReportReady ? 'done' : evidence.length > 1 ? 'active' : 'pending',
    },
    {title: 'Recovery confirmation', status: closed ? (status === 'RECOVERED' ? 'Recovered' : 'Closed') : 'Awaiting you', state: closed ? 'done' : 'pending'},
  ];
  // The first unfinished step is the one in progress.
  if (!steps.some(step => step.state === 'active')) {
    const next = steps.find(step => step.state === 'pending');
    if (next && !closed) next.state = 'active';
  }
  return steps;
}

type RecoveryTopSectionProps = {
  activeCase?: any;
  locations?: any[];
  onViewCaseDetails?: () => void;
  onRefreshLocation?: () => void;
  onWorkflowAction?: (
    action: 'markRecovered' | 'stopLostMode' | 'refreshWorkflow',
  ) => void;
};

function formatDate(value?: string) {
  if (!value) {
    return '—';
  }

  return new Date(value).toLocaleString();
}

export default function RecoveryTopSection({
  activeCase,
  locations = [],
  onViewCaseDetails,
  onRefreshLocation,
  onWorkflowAction,
}: RecoveryTopSectionProps) {
  const {t} = useI18n();
  const deviceName = activeCase?.device?.name ?? 'No active recovery case';
  const imei =
    activeCase?.device?.imei ??
    activeCase?.device?.serialNumber ??
    '—';
  const caseId = activeCase?.id ?? '—';
  const reportedAt = formatDate(activeCase?.openedAt ?? activeCase?.createdAt);
  const lastSeenAt = formatDate(
    activeCase?.lastSeenAt ?? activeCase?.updatedAt,
  );
  const statusLabel =
    activeCase?.status === 'OPEN'
      ? t('web.activeRecoveryCase.lostModeActive')
      : (activeCase?.status ?? t('web.activeRecoveryCase.lostModeActive')).toString().toUpperCase();
  const typeLabel = (activeCase?.type ?? (activeCase ? 'MISSING' : '—')).toString().toUpperCase();

  return (
    <section className="grid gap-4 xl:h-[clamp(215px,34vh,310px)] xl:shrink-0 xl:grid-cols-12 xl:gap-2.5">
      <div className="col-span-12 rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-xl xl:col-span-4 xl:flex xl:min-h-0 xl:flex-col xl:overflow-hidden xl:rounded-xl xl:p-3">
        <div className="mb-4 flex items-center justify-between xl:mb-2">
          <h2 className="text-xl font-bold xl:text-base">{t('web.recoveryTopSection.activeRecoveryCase')}</h2>
          <span className="flex items-center gap-2">
            <Badge className="bg-red-950 px-3 py-1 text-red-300 xl:py-0.5">
              {typeLabel}
            </Badge>
          </span>
        </div>

        <div className="mb-5 flex gap-4 rounded-xl border border-slate-800 bg-slate-950/30 p-4 xl:mb-2 xl:gap-3 xl:p-2">
          <div className="flex h-24 w-20 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-900/80 text-slate-200 xl:h-12 xl:w-10">
            {activeCase?.device?.id ? <DeviceImage deviceId={String(activeCase.device.id)} className="h-full w-full object-contain p-1" /> : <Smartphone className="h-8 w-8 xl:h-5 xl:w-5" />}
          </div>

          <div className="min-w-0">
            <p className="truncate text-sm font-semibold leading-tight text-white">
              {deviceName}
            </p>
            <p className="mt-3 text-[12.5px] text-slate-300 xl:mt-1 xl:text-xs">{t('web.recoveryTopSection.imei')} {imei}</p>
            <p className="mt-2 text-[12.5px] text-slate-300 xl:mt-0.5 xl:text-xs">
              {t('web.recoveryTopSection.caseId')} {caseId}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 rounded-xl border border-slate-800 bg-slate-950/30 p-4 xl:gap-2 xl:p-2">
          <div>
            <p className="text-[12.5px] text-slate-400">{t('web.recoveryTopSection.reported')}</p>
            <p className="mt-2 text-[12.5px] text-slate-200 xl:mt-0.5 xl:text-[11px] xl:leading-tight">{reportedAt}</p>
          </div>
          <div>
            <p className="text-[12.5px] text-slate-400">{t('web.advanced.lastSeen')}</p>
            <p className="mt-2 text-[12.5px] text-slate-200 xl:mt-0.5 xl:text-[11px] xl:leading-tight">{lastSeenAt}</p>
          </div>
          <div>
            <p className="text-[12.5px] text-slate-400">{t('web.advanced.status')}</p>
            <p className="mt-2 text-[12.5px] font-semibold text-red-400 xl:mt-0.5 xl:text-[11px]">
              {statusLabel}
            </p>
          </div>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:mt-auto xl:gap-2 xl:pt-2">
          <Button
            variant="outline"
            className="h-12 border-slate-700 bg-transparent text-white hover:bg-slate-800 xl:h-8 xl:whitespace-nowrap xl:px-2 xl:text-[11px]"
            onClick={onViewCaseDetails}>
            {t('web.recoveryTopSection.viewCaseDetails')}
          </Button>

          <Button
            className="h-12 bg-cyan-400 text-slate-950 hover:bg-cyan-300 xl:h-8 xl:whitespace-nowrap xl:px-2 xl:text-[11px]"
            onClick={() => {
              const reportCaseId =
                activeCase?.caseId ?? activeCase?.id ?? caseId;
              downloadPoliceReport(reportCaseId).catch(error => toast.error(error instanceof Error ? error.message : 'Police report failed'));
            }}>
            {t('web.recoveryTopSection.generatePoliceReport')}
          </Button>
        </div>
      </div>

      <LastKnownLocation
        activeCase={activeCase}
        onViewCaseDetails={onViewCaseDetails}
        onRefreshLocation={onRefreshLocation}
      />
      <RecoveryWorkflow
        onAction={onWorkflowAction}
        steps={buildWorkflow(activeCase, locations.length, locations[0]?.recordedAt || locations[0]?.createdAt || locations[0]?.capturedAt)}
        status={String(activeCase?.status || '').toUpperCase()}
        hasCase={Boolean(activeCase)}
        lostModeActive={['LOST_MODE_ACTIVE', 'LOCKED'].includes(String(activeCase?.status || '').toUpperCase())}
      />
    </section>
  );
}

function LastKnownLocation({
  activeCase,
  onViewCaseDetails,
  onRefreshLocation,
}: {
  activeCase?: any;
  onViewCaseDetails?: () => void;
  onRefreshLocation?: () => void;
}) {
  const {t, tx} = useI18n();
  const mapElementRef = useRef<HTMLDivElement | null>(null);
  const leafletRef = useRef<typeof import('leaflet') | null>(null);
  const mapRef = useRef<any>(null);
  const layerRef = useRef<any>(null);
  const registrationLayerRef = useRef<any>(null); // R8.3: where the case's device was registered; its own layer so live updates never redraw or move it
  const [locationPoints, setLocationPoints] = useState<any[]>([]);
  const [lastUpdateAt, setLastUpdateAt] = useState<string>(
    new Date().toISOString(),
  );

  const fallbackLat = 37.7893;
  const fallbackLng = -122.4014;

  const fallbackPoint = useMemo(() => {
    const known = activeCase?.lastLocation ?? activeCase?.location ?? (typeof activeCase?.lastKnownLocation === 'object' ? activeCase.lastKnownLocation : null);
    const lat = Number(known?.lat ?? known?.latitude);
    const lng = Number(known?.lng ?? known?.longitude);
    const real = isValidCoordinate(lat, lng);

    return {
      placeholder: !real,
      lat: real ? lat : fallbackLat,
      lng: real ? lng : fallbackLng,
      // Accuracy is only shown when the device reported one; there is no default.
      accuracy: accuracyMeters(activeCase?.lastLocation?.accuracyMeters ?? activeCase?.location?.accuracyMeters),
      source: 'device-heartbeat',
      createdAt:
        activeCase?.lastSeenAt ??
        activeCase?.updatedAt ??
        new Date().toISOString(),
    };
  }, [activeCase, fallbackLat, fallbackLng]);

  const activeDeviceId = String(
    activeCase?.device?.id ?? activeCase?.deviceId ?? activeCase?.device_id ?? '',
  ).trim();
  const streamPoint = locationPoints[0] ?? fallbackPoint;
  const previousPoint = locationPoints[1] ?? null;

  const speedKph = useMemo(() => {
    if (!previousPoint) {
      return 0;
    }

    const p1 = Number(streamPoint.lat);
    const p2 = Number(previousPoint.lat);
    const q1 = Number(streamPoint.lng);
    const q2 = Number(previousPoint.lng);

    if (![p1, p2, q1, q2].every(Number.isFinite)) {
      return 0;
    }

    const dxKm = (q1 - q2) * 88.8;
    const dyKm = (p1 - p2) * 111;
    const distanceKm = Math.sqrt(dxKm * dxKm + dyKm * dyKm);
    const t1 = new Date(streamPoint.createdAt || Date.now()).getTime();
    const t2 = new Date(previousPoint.createdAt || Date.now()).getTime();
    const hours = Math.max(Math.abs(t1 - t2) / 3600000, 1 / 3600);
    return Math.min(120, Math.round(distanceKm / hours));
  }, [previousPoint, streamPoint]);

  const heading = useMemo(() => {
    if (!previousPoint) {
      return 'N/A';
    }

    const dy = Number(streamPoint.lat) - Number(previousPoint.lat);
    const dx = Number(streamPoint.lng) - Number(previousPoint.lng);
    if (
      !Number.isFinite(dy) ||
      !Number.isFinite(dx) ||
      (Math.abs(dy) < 0.00001 && Math.abs(dx) < 0.00001)
    ) {
      return 'Stationary';
    }

    if (Math.abs(dy) > Math.abs(dx)) {
      return dy > 0 ? 'Northbound' : 'Southbound';
    }
    return dx > 0 ? 'Eastbound' : 'Westbound';
  }, [previousPoint, streamPoint]);

  useEffect(() => {
    if (!mapElementRef.current || mapRef.current) {
      return;
    }

    const L = require('leaflet') as typeof import('leaflet');
    leafletRef.current = L;

    const map = L.map(mapElementRef.current, {
      zoomControl: true,
      attributionControl: true,
    }).setView([fallbackPoint.lat, fallbackPoint.lng], fallbackPoint.placeholder ? 2 : 14);

    map.attributionControl.setPrefix(false);
    L.tileLayer(OSM_TILE_URL, {
      attribution: OSM_ATTRIBUTION,
      maxZoom: 19,
    }).addTo(map);

    layerRef.current = L.layerGroup().addTo(map);
    registrationLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    const resizeObserver =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver(() => map.invalidateSize());
    resizeObserver?.observe(mapElementRef.current);

    return () => {
      resizeObserver?.disconnect();
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
      registrationLayerRef.current = null;
    };
  }, [fallbackPoint.lat, fallbackPoint.lng]);

  // R8.3: the Registration Location (or First Known Location) of the device this case is about.
  useEffect(() => {
    const L = leafletRef.current;
    const layer = registrationLayerRef.current;
    if (!L || !layer || !activeDeviceId) return;
    let cancelled = false;
    void loadRegistrationMarkers().then(items => { if (!cancelled && registrationLayerRef.current === layer) drawRegistrationMarkers(L, layer, items, activeDeviceId); });
    return () => { cancelled = true; };
  }, [activeDeviceId, fallbackPoint.lat, fallbackPoint.lng]);

  useEffect(() => {
    let cancelled = false;

    async function fetchLocations() {
      if (!activeCase?.id) {
        setLocationPoints(current =>
          current.length ? current : [fallbackPoint],
        );
        setLastUpdateAt(new Date().toISOString());
        return;
      }

      try {
        const rows = await recoveryApi.listCaseLocations(activeCase.id);
        if (cancelled) {
          return;
        }

        if (Array.isArray(rows) && rows.length) {
          const sanitized = rows
            .map((point: any) => ({
              ...point,
              lat: Number(point.lat),
              lng: Number(point.lng),
              accuracy: accuracyMeters(point.accuracy),
            }))
            .filter(
              (point: any) =>
                Number.isFinite(point.lat) && Number.isFinite(point.lng),
            );

          setLocationPoints(sanitized.length ? sanitized : [fallbackPoint]);
        } else {
          setLocationPoints([fallbackPoint]);
        }

        setLastUpdateAt(new Date().toISOString());
      } catch {
        if (!cancelled) {
          setLocationPoints([fallbackPoint]);
        }
      }
    }

    void fetchLocations();
    const timer = window.setInterval(fetchLocations, 15000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeCase?.id, fallbackPoint]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const source = new EventSource(recoveryApi.locationStreamUrl());

    source.onmessage = event => {
      try {
        const payload = JSON.parse(event.data || '{}');
        const lat = Number(payload.lat);
        const lng = Number(payload.lng);
        const deviceId = String(payload.deviceId ?? '').trim();

        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          return;
        }

        if (activeDeviceId && deviceId && deviceId !== activeDeviceId) {
          return;
        }

        const createdAt =
          payload.updatedAt ?? payload.recordedAt ?? new Date().toISOString();
        const nextPoint = {
          lat,
          lng,
          accuracy: accuracyMeters(payload.accuracy),
          source: 'device-agent-live',
          createdAt,
          deviceId,
        };

        setLocationPoints(current => {
          const withoutDuplicate = current.filter(
            point =>
              !(
                String(point.deviceId ?? '') === deviceId &&
                String(point.createdAt ?? '') === createdAt
              ),
          );

          return [nextPoint, ...withoutDuplicate].slice(0, 50);
        });
        setLastUpdateAt(createdAt);
      } catch {
        // Ignore malformed SSE packets and keep the existing map state.
      }
    };

    return () => {
      source.close();
    };
  }, [activeDeviceId]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!L || !map || !layer) {
      return;
    }

    layer.clearLayers();

    const points = (locationPoints.length ? locationPoints : [fallbackPoint])
      .filter((point: any) => !point.placeholder)
      .slice()
      .reverse();
    const latLngs = points.map(
      (point: any) =>
        [Number(point.lat), Number(point.lng)] as [number, number],
    );

    if (latLngs.length > 1) {
      L.polyline(latLngs, {
        color: '#22d3ee',
        weight: 3,
        opacity: 0.95,
      }).addTo(layer);
    }

    latLngs.forEach((latLng, index) => {
      const isLatest = index === latLngs.length - 1;
      // Uncertainty radius for the latest fix, only when the device reported an accuracy.
      if (isLatest && typeof points[index]?.accuracy === 'number' && points[index].accuracy > 0) {
        L.circle(latLng, {radius: points[index].accuracy, color: '#ef4444', weight: 1, fillColor: '#ef4444', fillOpacity: 0.12, interactive: false}).addTo(layer);
      }
      L.circleMarker(latLng, {
        radius: isLatest ? 8 : 5,
        color: isLatest ? '#ef4444' : '#38bdf8',
        fillColor: isLatest ? '#f87171' : '#7dd3fc',
        fillOpacity: 0.9,
        weight: 2,
      })
        .bindPopup(
          `Point ${index + 1}<br/>Lat ${latLng[0].toFixed(
            5,
          )}, Lng ${latLng[1].toFixed(5)}<br/>${
            isLatest ? 'Latest location' : 'History'
          }${typeof points[index]?.accuracy === 'number' ? `<br/>Accuracy ±${Math.round(points[index].accuracy)} m` : ''}`,
        )
        .addTo(layer);
    });

    const current = latLngs[latLngs.length - 1] ?? [
      fallbackPoint.lat,
      fallbackPoint.lng,
    ];
    if (latLngs.length > 1) {
      map.fitBounds(L.latLngBounds(latLngs), {padding: [24, 24]});
    } else {
      map.setView(current, 15, {animate: true});
    }
  }, [fallbackPoint, locationPoints]);

  const trackedAt = formatDate(
    activeCase?.lastSeenAt ?? activeCase?.updatedAt ?? activeCase?.openedAt,
  );
  const noFix = Boolean(streamPoint.placeholder);
  const address = noFix
    ? 'No location reported yet'
    : (streamPoint.address ??
      activeCase?.lastLocation?.address ??
      activeCase?.location?.address ??
      `${Number(streamPoint.lat).toFixed(4)}, ${Number(streamPoint.lng).toFixed(4)}`);
  const trackingLive = !noFix && ['LOST_MODE_ACTIVE', 'LOCKED'].includes(String(activeCase?.status || '').toUpperCase());

  return (
    <div className="col-span-12 rounded-2xl border border-slate-800 bg-slate-900/70 px-6 pb-6 pt-3 shadow-xl xl:col-span-5 xl:flex xl:min-h-0 xl:flex-col xl:overflow-hidden xl:rounded-xl xl:px-3 xl:pb-3 xl:pt-1">
      {/* Title and Refresh share the top row, close to the border; the MAP / View Timeline buttons sit under them and the rest is map. */}
      <div className="flex items-center justify-between gap-3 xl:shrink-0">
        <h2 className="text-lg font-bold leading-tight xl:text-base">{t('web.recoveryTopSection.lastKnownLocation')}</h2>
        <Button
          variant="outline"
          className="h-8 shrink-0 border-slate-700 bg-transparent px-4 text-sm text-white hover:bg-slate-800 xl:h-7 xl:text-xs"
          onClick={onRefreshLocation}>
          {t('web.advanced.refresh')}
        </Button>
      </div>

      <div className="mb-2 mt-0.5 xl:mb-1.5 xl:shrink-0">
        <div role="tablist" aria-label={t('web.recoveryTopSection.lastKnownLocation')} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm text-white xl:text-xs">
          <button
            type="button"
            role="tab"
            aria-selected="true"
            className="font-medium text-sky-200 underline decoration-sky-300 underline-offset-4">
            {tx('MAP')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected="false"
            className="text-white hover:text-sky-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-400"
            onClick={onViewCaseDetails}>
            {t('web.recoveryTopSection.viewTimeline')}
          </button>
          {trackingLive ? (
            <Badge className="bg-emerald-950 px-2.5 py-0.5 text-xs text-emerald-300">
              <span className="mr-1.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-300" />
              {t('web.recoveryTopSection.liveTracking')}
            </Badge>
          ) : (
            <Badge className="bg-slate-800 px-2.5 py-0.5 text-xs text-slate-300">
              {noFix ? tx('No location yet') : freshnessOf(streamPoint.createdAt) === 'stale' ? tx('Stale') : tx('Last known')}
            </Badge>
          )}
        </div>
      </div>

      <div
        className="isavecloud-world-map relative h-64 overflow-hidden rounded-2xl border border-slate-800 bg-[#102033] xl:h-auto xl:min-h-[50px] xl:flex-1"
        title={noFix ? undefined : `${address} - ${trackedAt}`}>
        <div ref={mapElementRef} className="h-full w-full" />
      </div>
    </div>
  );
}

function RecoveryWorkflow({
  onAction,
  steps,
  status,
  hasCase,
  lostModeActive,
}: {
  steps: WorkflowStep[];
  status: string;
  hasCase: boolean;
  lostModeActive: boolean;
  onAction?: (
    action: 'markRecovered' | 'stopLostMode' | 'refreshWorkflow',
  ) => void;
}) {
  const {t, tx} = useI18n();
  return (
    <div className="col-span-12 rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-xl xl:col-span-3 xl:flex xl:min-h-0 xl:flex-col xl:overflow-hidden xl:rounded-xl xl:p-3">
      <div className="mb-6 flex items-center justify-between gap-2 xl:mb-2 xl:shrink-0">
        <h2 className="text-xl font-bold xl:whitespace-nowrap xl:text-sm 2xl:text-base">{t('web.recoveryTopSection.recoveryWorkflow')}</h2>
        <Button
          variant="outline"
          className="h-8 border-slate-700 bg-transparent px-3 text-xs text-white hover:bg-slate-800 xl:h-7"
          onClick={() => onAction?.('refreshWorkflow')}>
          {t('web.advanced.refresh')}
        </Button>
      </div>

      <div className="relative space-y-5 xl:min-h-0 xl:flex-1 xl:space-y-0 xl:flex xl:flex-col xl:justify-between xl:overflow-hidden">
        <div className="absolute left-2.75 top-6 h-[calc(100%-42px)] w-px bg-slate-700" />

        {steps.map(step => (
          <div key={step.title} className="relative flex gap-5 xl:gap-3">
            <div
              className={[
                'z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full',
                step.state === 'done'
                  ? 'bg-emerald-500 text-slate-950'
                  : step.state === 'active'
                  ? 'bg-blue-500 text-slate-950'
                  : 'bg-slate-600 text-slate-300',
              ].join(' ')}>
              {step.state === 'done' ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : (
                <span className="h-2 w-2 rounded-full bg-current" />
              )}
            </div>

            <div className="xl:flex xl:min-w-0 xl:flex-1 xl:items-baseline xl:justify-between xl:gap-2">
              <p className="text-sm font-semibold leading-tight text-white xl:truncate xl:text-xs">{tx(step.title)}</p>
              <p
                className={[
                  'mt-1 text-xs xl:mt-0 xl:shrink-0 xl:text-[10px]',
                  step.state === 'done'
                    ? 'text-slate-400'
                    : step.state === 'active'
                    ? 'text-blue-400'
                    : 'text-slate-500',
                ].join(' ')}>
                {step.status}
              </p>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-6 grid gap-2 xl:mt-2 xl:shrink-0 xl:grid-cols-2 xl:gap-1.5">
        <Button
          disabled={!hasCase || status === 'RECOVERED' || status === 'CLOSED'}
          className="h-10 bg-emerald-500 text-slate-950 hover:bg-emerald-400 disabled:opacity-40 xl:h-8 xl:whitespace-nowrap xl:px-1 xl:text-[11px]"
          onClick={() => onAction?.('markRecovered')}>
          {t('web.recoveryTopSection.markRecovered')}
        </Button>
        <Button
          variant="outline"
          disabled={!lostModeActive}
          className="h-10 border-red-800 bg-red-950/30 text-red-200 hover:bg-red-950/50 disabled:opacity-40 xl:h-8 xl:whitespace-nowrap xl:px-1 xl:text-[11px]"
          onClick={() => onAction?.('stopLostMode')}>
          {t('web.caseOverview.stopLostMode')}
        </Button>
      </div>
    </div>
  );
}
