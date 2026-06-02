'use client';

import {useEffect, useMemo, useRef, useState} from 'react';
import {CheckCircle2, Smartphone} from 'lucide-react';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import {recoveryApi} from '@/features/recovery/services/recovery.api';
import {downloadPoliceReport} from '@/lib/police-report-api';

const workflow = [
  {title: 'Case reported', status: 'Completed', state: 'done'},
  {title: 'Lost mode enabled', status: 'Completed', state: 'done'},
  {title: 'Tracking active', status: 'In progress', state: 'active'},
  {title: 'Evidence package', status: 'Pending', state: 'pending'},
  {title: 'Recovery confirmation', status: 'Pending', state: 'pending'},
] as const;

type RecoveryTopSectionProps = {
  activeCase?: any;
  onViewCaseDetails?: () => void;
  onRefreshLocation?: () => void;
  onWorkflowAction?: (
    action: 'markRecovered' | 'stopLostMode' | 'refreshWorkflow',
  ) => void;
};

function formatDate(value?: string) {
  if (!value) {
    return 'May 20, 2024 10:24 AM';
  }

  return new Date(value).toLocaleString();
}

export default function RecoveryTopSection({
  activeCase,
  onViewCaseDetails,
  onRefreshLocation,
  onWorkflowAction,
}: RecoveryTopSectionProps) {
  const deviceName = activeCase?.device?.name ?? 'iPhone 14 Pro Max';
  const imei =
    activeCase?.device?.imei ??
    activeCase?.device?.serialNumber ??
    '358604012345678';
  const caseId = activeCase?.id ?? 'RC-2024-0001';
  const reportedAt = formatDate(activeCase?.openedAt ?? activeCase?.createdAt);
  const lastSeenAt = formatDate(
    activeCase?.lastSeenAt ?? activeCase?.updatedAt,
  );
  const statusLabel =
    activeCase?.status === 'OPEN'
      ? 'LOST MODE ACTIVE'
      : (activeCase?.status ?? 'LOST MODE ACTIVE').toString().toUpperCase();
  const typeLabel = (activeCase?.type ?? 'STOLEN').toString().toUpperCase();

  return (
    <section className="grid gap-4 xl:grid-cols-12">
      <div className="col-span-12 rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-xl xl:col-span-4">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-xl font-bold">Active Recovery Case</h2>
          <Badge className="bg-red-950 px-3 py-1 text-red-300">
            {typeLabel}
          </Badge>
        </div>

        <div className="mb-5 flex gap-4 rounded-xl border border-slate-800 bg-slate-950/30 p-4">
          <div className="flex h-24 w-20 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-900/80 text-slate-200">
            <Smartphone className="h-8 w-8" />
          </div>

          <div className="min-w-0">
            <p className="truncate text-sm font-semibold leading-tight text-white">
              {deviceName}
            </p>
            <p className="mt-3 text-[12.5px] text-slate-300">IMEI: {imei}</p>
            <p className="mt-2 text-[12.5px] text-slate-300">
              Case ID: {caseId}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-3 rounded-xl border border-slate-800 bg-slate-950/30 p-4">
          <div>
            <p className="text-[12.5px] text-slate-400">Reported</p>
            <p className="mt-2 text-[12.5px] text-slate-200">{reportedAt}</p>
          </div>
          <div>
            <p className="text-[12.5px] text-slate-400">Last Seen</p>
            <p className="mt-2 text-[12.5px] text-slate-200">{lastSeenAt}</p>
          </div>
          <div>
            <p className="text-[12.5px] text-slate-400">Status</p>
            <p className="mt-2 text-[12.5px] font-semibold text-red-400">
              {statusLabel}
            </p>
          </div>
        </div>

        <div className="mt-6 grid gap-3 sm:grid-cols-2">
          <Button
            variant="outline"
            className="h-12 border-slate-700 bg-transparent text-white hover:bg-slate-800"
            onClick={onViewCaseDetails}>
            View Case Details
          </Button>

          <Button
            className="h-12 bg-cyan-400 text-slate-950 hover:bg-cyan-300"
            onClick={() => {
              const reportCaseId =
                activeCase?.caseId ?? activeCase?.id ?? caseId;
              downloadPoliceReport(reportCaseId);
            }}>
            Generate Police Report
          </Button>
        </div>
      </div>

      <LastKnownLocation
        activeCase={activeCase}
        onViewCaseDetails={onViewCaseDetails}
        onRefreshLocation={onRefreshLocation}
      />
      <RecoveryWorkflow onAction={onWorkflowAction} />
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
  const mapElementRef = useRef<HTMLDivElement | null>(null);
  const leafletRef = useRef<typeof import('leaflet') | null>(null);
  const mapRef = useRef<any>(null);
  const layerRef = useRef<any>(null);
  const [locationPoints, setLocationPoints] = useState<any[]>([]);
  const [lastUpdateAt, setLastUpdateAt] = useState<string>(
    new Date().toISOString(),
  );

  const fallbackLat = 37.7893;
  const fallbackLng = -122.4014;

  const fallbackPoint = useMemo(() => {
    const lat = Number(
      activeCase?.lastLocation?.lat ?? activeCase?.location?.lat ?? fallbackLat,
    );
    const lng = Number(
      activeCase?.lastLocation?.lng ?? activeCase?.location?.lng ?? fallbackLng,
    );

    return {
      lat: Number.isFinite(lat) ? lat : fallbackLat,
      lng: Number.isFinite(lng) ? lng : fallbackLng,
      accuracy:
        Number(
          activeCase?.lastLocation?.accuracyMeters ??
            activeCase?.location?.accuracyMeters ??
            8,
        ) || 8,
      source: 'device-heartbeat',
      createdAt:
        activeCase?.lastSeenAt ??
        activeCase?.updatedAt ??
        new Date().toISOString(),
    };
  }, [activeCase, fallbackLat, fallbackLng]);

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
    }).setView([fallbackPoint.lat, fallbackPoint.lng], 14);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    }).addTo(map);

    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, [fallbackPoint.lat, fallbackPoint.lng]);

  useEffect(() => {
    let cancelled = false;

    async function fetchLocations() {
      if (!activeCase?.id) {
        setLocationPoints([fallbackPoint]);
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
              accuracy: Number(point.accuracy ?? 8),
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
    const timer = window.setInterval(fetchLocations, 30000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeCase?.id, fallbackPoint]);

  useEffect(() => {
    const L = leafletRef.current;
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!L || !map || !layer) {
      return;
    }

    layer.clearLayers();

    const points = (locationPoints.length ? locationPoints : [fallbackPoint])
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
          }`,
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
  const address =
    activeCase?.lastLocation?.address ??
    activeCase?.location?.address ??
    '123 Main St, San Francisco, CA 94105, USA';
  const accuracy =
    activeCase?.lastLocation?.accuracyMeters ??
    activeCase?.location?.accuracyMeters ??
    8;

  return (
    <div className="col-span-12 rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-xl xl:col-span-5">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="text-lg font-bold">Last Known Location</h2>
        <div className="flex items-center gap-2">
          <Badge className="bg-emerald-950 px-2.5 py-0.5 text-xs text-emerald-300">
            <span className="mr-1.5 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-300" />
            Live Tracking
          </Badge>
          <Button
            variant="outline"
            className="h-8 border-slate-700 bg-transparent px-3 text-xs text-white hover:bg-slate-800"
            onClick={onRefreshLocation}>
            Refresh
          </Button>
        </div>
      </div>

      <div className="relative h-47.5 overflow-hidden rounded-xl border border-slate-800 bg-[#102033]">
        <div ref={mapElementRef} className="h-full w-full" />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl border border-slate-800 bg-slate-950/35 p-3 text-[11px] text-slate-300">
        <p>
          Lat:{' '}
          <span className="font-semibold text-cyan-300">
            {Number(streamPoint.lat).toFixed(5)}
          </span>
        </p>
        <p>
          Lng:{' '}
          <span className="font-semibold text-cyan-300">
            {Number(streamPoint.lng).toFixed(5)}
          </span>
        </p>
        <p>
          Speed:{' '}
          <span className="font-semibold text-cyan-300">{speedKph} km/h</span>
        </p>
        <p>
          Heading:{' '}
          <span className="font-semibold text-cyan-300">{heading}</span>
        </p>
        <p>
          Source:{' '}
          <span className="font-semibold text-cyan-300">
            {streamPoint.source ?? 'device-heartbeat'}
          </span>
        </p>
        <p>
          Flow Updated:{' '}
          <span className="font-semibold text-cyan-300">
            {formatDate(lastUpdateAt)}
          </span>
        </p>
      </div>

      <div className="mt-5 flex items-end justify-between gap-4">
        <div>
          <p className="text-[15px] font-semibold text-white">
            {formatDate(streamPoint.createdAt ?? trackedAt)}
          </p>
          <p className="mt-2 text-[13px] text-slate-300">{address}</p>
          <p className="mt-2 text-xs text-slate-400">
            Accuracy: {Number(streamPoint.accuracy ?? accuracy)}m
          </p>
        </div>

        <Button
          variant="outline"
          className="h-12 min-w-40 border-slate-700 bg-transparent text-white hover:bg-slate-800"
          onClick={onViewCaseDetails}>
          View Timeline
        </Button>
      </div>
    </div>
  );
}

function RecoveryWorkflow({
  onAction,
}: {
  onAction?: (
    action: 'markRecovered' | 'stopLostMode' | 'refreshWorkflow',
  ) => void;
}) {
  return (
    <div className="col-span-12 rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-xl xl:col-span-3">
      <div className="mb-6 flex items-center justify-between gap-2">
        <h2 className="text-xl font-bold">Recovery Workflow</h2>
        <Button
          variant="outline"
          className="h-8 border-slate-700 bg-transparent px-3 text-xs text-white hover:bg-slate-800"
          onClick={() => onAction?.('refreshWorkflow')}>
          Refresh
        </Button>
      </div>

      <div className="relative space-y-5">
        <div className="absolute left-2.75 top-6 h-[calc(100%-42px)] w-px bg-slate-700" />

        {workflow.map(step => (
          <div key={step.title} className="relative flex gap-5">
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

            <div>
              <p className="text-sm font-semibold text-white">{step.title}</p>
              <p
                className={[
                  'mt-1 text-xs',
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

      <div className="mt-6 grid gap-2">
        <Button
          className="h-10 bg-emerald-500 text-slate-950 hover:bg-emerald-400"
          onClick={() => onAction?.('markRecovered')}>
          Mark Recovered
        </Button>
        <Button
          variant="outline"
          className="h-10 border-red-800 bg-red-950/30 text-red-200 hover:bg-red-950/50"
          onClick={() => onAction?.('stopLostMode')}>
          Stop Lost Mode
        </Button>
      </div>
    </div>
  );
}
