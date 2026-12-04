'use client';

/**
 * World map for the Admin Center's Access & IP Monitoring card (pure SVG, no tiles, no third-party requests).
 *
 * - Country borders come from the same Natural Earth 1:110m file the Mapping page uses (/maps/countries-110m.geojson);
 *   until it loads, coarse outlines stand in so the card never flashes empty.
 * - One pin per country where users registered from (Global User Map data: registration-profile country, not live IP
 *   geolocation). Pin area follows the user count; countries with users are shaded on one sequential hue.
 * - Zoom (buttons or double-click), drag to pan, fit-to-users, fullscreen. Hover finds the nearest pin; arrow keys step
 *   through countries by size; a click or Enter opens that country on the Mapping page.
 */
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {KeyboardEvent, PointerEvent as ReactPointerEvent} from 'react';
import {useRouter} from 'next/navigation';
import {LocateFixed, Maximize2, Minimize2, Minus, Plus} from 'lucide-react';
import type {UserMapCountry} from './admin-data';

// Coarse fallback outlines ([longitude, latitude]) shown until the real borders load.

type Ring = ReadonlyArray<readonly [number, number]>;
const LAND: ReadonlyArray<Ring> = [
  // North America
  [[-168, 66], [-162, 70], [-141, 70], [-128, 70], [-115, 68], [-95, 72], [-85, 70], [-80, 63], [-94, 60], [-93, 52], [-83, 55], [-79, 52], [-76, 60], [-65, 60], [-60, 55], [-56, 52], [-66, 45], [-70, 42], [-76, 36], [-81, 31], [-80, 25], [-83, 29], [-90, 30], [-97, 27], [-97, 22], [-90, 21], [-87, 21], [-88, 16], [-83, 10], [-79, 9], [-83, 8], [-86, 12], [-92, 15], [-105, 20], [-110, 24], [-112, 29], [-117, 32], [-121, 35], [-124, 40], [-124, 47], [-130, 55], [-140, 60], [-150, 60], [-158, 57], [-165, 60]],
  // Greenland
  [[-73, 78], [-60, 82], [-30, 83], [-20, 80], [-20, 70], [-40, 62], [-50, 64], [-55, 70]],
  // South America
  [[-80, 9], [-72, 12], [-62, 10], [-52, 5], [-50, 0], [-40, -3], [-35, -8], [-39, -15], [-41, -22], [-48, -26], [-53, -34], [-58, -38], [-65, -42], [-68, -52], [-72, -54], [-75, -48], [-73, -37], [-71, -30], [-70, -18], [-76, -14], [-81, -5], [-80, 0]],
  // Europe and Scandinavia
  [[-10, 36], [-9, 43], [-2, 44], [-4, 48], [2, 51], [8, 54], [10, 57], [5, 60], [5, 62], [14, 68], [24, 71], [30, 70], [28, 60], [24, 56], [20, 54], [14, 54], [12, 45], [16, 41], [18, 40], [15, 38], [10, 44], [3, 43], [-6, 36]],
  // British Isles
  [[-5, 50], [2, 51], [-2, 57], [-6, 58], [-8, 54]],
  // Africa
  [[-17, 21], [-10, 30], [-6, 36], [10, 37], [20, 33], [32, 31], [35, 28], [43, 12], [51, 12], [45, 3], [40, -5], [40, -15], [35, -24], [27, -34], [18, -34], [12, -18], [13, -8], [9, -2], [9, 4], [-5, 5], [-13, 8], [-17, 14]],
  // Asia
  [[30, 70], [60, 70], [75, 73], [100, 78], [115, 73], [140, 72], [160, 70], [180, 68], [170, 60], [160, 55], [142, 52], [140, 45], [132, 43], [128, 38], [126, 34], [121, 30], [122, 25], [110, 20], [108, 12], [104, 9], [100, 13], [98, 8], [100, 2], [104, 1], [98, 17], [92, 22], [86, 20], [80, 15], [78, 8], [73, 17], [72, 22], [66, 25], [57, 25], [56, 27], [48, 30], [44, 37], [36, 37], [28, 41], [30, 45], [40, 47], [50, 47], [60, 55], [50, 60]],
  // Arabian Peninsula
  [[35, 28], [43, 13], [52, 16], [58, 22], [56, 26], [48, 30], [39, 30]],
  // Japan
  [[130, 32], [135, 34], [141, 38], [142, 44], [140, 40], [135, 36]],
  // Borneo and Sumatra
  [[109, 1], [118, 7], [119, -3], [111, -3]],
  [[95, 5], [104, -3], [106, -6], [98, 0]],
  // Australia
  [[114, -22], [122, -18], [130, -12], [136, -12], [142, -11], [146, -19], [153, -26], [150, -37], [141, -38], [135, -34], [129, -32], [115, -34]],
  // New Zealand
  [[172, -34], [178, -38], [174, -42], [168, -46], [171, -41]],
];

const toPath = (ring: Ring): string => `${ring.map(([lon, lat], index) => `${index === 0 ? 'M' : 'L'}${(lon + 180).toFixed(1)} ${(90 - lat).toFixed(1)}`).join(' ')}Z`;
const LAND_PATH = LAND.map(toPath).join(' ');

// ---- real borders (loaded once per page, shared by every map instance)
type Geometry = {type: 'Polygon'; coordinates: number[][][]} | {type: 'MultiPolygon'; coordinates: number[][][][]};
type CountryShape = {code: string; name: string; d: string};
let shapesPromise: Promise<CountryShape[]> | null = null;
const ringPath = (ring: number[][]): string => `${ring.map(([lon, lat], index) => `${index === 0 ? 'M' : 'L'}${(lon + 180).toFixed(2)} ${(90 - lat).toFixed(2)}`).join('')}Z`;
function loadShapes(): Promise<CountryShape[]> {
  shapesPromise ??= fetch('/maps/countries-110m.geojson')
    .then(response => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
    .then((data: {features?: Array<{properties?: {code?: string; name?: string}; geometry?: Geometry}>}) =>
      (data.features ?? []).flatMap(feature => {
        const geometry = feature.geometry;
        if (!geometry) return [];
        const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : [];
        const d = polygons.map(polygon => polygon.map(ringPath).join('')).join('');
        return d ? [{code: String(feature.properties?.code ?? ''), name: String(feature.properties?.name ?? ''), d}] : [];
      }))
    .catch(() => { shapesPromise = null; return []; });
  return shapesPromise;
}

// ---- view box: x = longitude + 180, y = 90 - latitude
type View = {x: number; y: number; w: number; h: number};
const BASE: View = {x: 0, y: 8, w: 360, h: 150}; // 82°N to 60°S: Antarctica and the empty Arctic are left out
const MAX_ZOOM = 10;
const PIN = '#38bdf8';
const PIN_ACTIVE = '#f0f9ff';
const SURFACE = '#041326';
const flag = (code: string): string => (/^[A-Z]{2}$/.test(code) ? String.fromCodePoint(...code.split('').map(c => 0x1f1a5 + c.charCodeAt(0))) : '');

function clampView(view: View): View {
  const w = Math.min(BASE.w, Math.max(BASE.w / MAX_ZOOM, view.w));
  const h = w * (BASE.h / BASE.w);
  const x = Math.min(BASE.x + BASE.w - w, Math.max(BASE.x, view.x));
  const y = Math.min(BASE.y + BASE.h - h, Math.max(BASE.y, view.y));
  return {x, y, w, h};
}

export default function WorldMap({label, pins = []}: {label: string; pins?: ReadonlyArray<UserMapCountry>}): React.JSX.Element {
  const router = useRouter();
  const svgRef = useRef<SVGSVGElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{x: number; y: number; view: View; moved: boolean} | null>(null);
  const tween = useRef<number | null>(null);
  const [shapes, setShapes] = useState<CountryShape[]>([]);
  const [view, setView] = useState<View>(BASE);
  const [active, setActive] = useState<string | null>(null);
  const [tip, setTip] = useState<{left: number; top: number; flip: boolean} | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    let live = true;
    void loadShapes().then(result => { if (live) setShapes(result); });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === boxRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const zoom = BASE.w / view.w;

  // Largest first so keyboard order follows importance; drawn smallest-last so small pins sit on top of big ones.
  const ranked = useMemo(() => [...pins].filter(pin => pin.users > 0).sort((a, b) => b.users - a.users), [pins]);
  const max = ranked[0]?.users ?? 1;
  const total = ranked.reduce((sum, pin) => sum + pin.users, 0);
  const usersByCode = useMemo(() => new Map(ranked.map(pin => [pin.code, pin.users])), [ranked]);
  const placed = useMemo(
    () => ranked.map(pin => ({...pin, x: pin.lng + 180, y: 90 - pin.lat, size: 0.35 + 0.65 * Math.sqrt(pin.users / max)})),
    [ranked, max],
  );
  const current = active ? placed.find(pin => pin.code === active) ?? null : null;
  // Pins keep their on-screen size while zooming.
  const radius = (size: number) => (2.2 + 3.6 * size) / zoom;

  const animateTo = useCallback((target: View) => {
    const next = clampView(target);
    if (tween.current) cancelAnimationFrame(tween.current);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return setView(next);
    const start = performance.now();
    setView(from => {
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / 260);
        const e = 1 - (1 - t) ** 3;
        setView({x: from.x + (next.x - from.x) * e, y: from.y + (next.y - from.y) * e, w: from.w + (next.w - from.w) * e, h: from.h + (next.h - from.h) * e});
        if (t < 1) tween.current = requestAnimationFrame(step);
      };
      tween.current = requestAnimationFrame(step);
      return from;
    });
  }, []);
  useEffect(() => () => { if (tween.current) cancelAnimationFrame(tween.current); }, []);

  const zoomAt = (factor: number, cx = view.x + view.w / 2, cy = view.y + view.h / 2) => {
    const w = view.w / factor;
    const h = view.h / factor;
    animateTo({x: cx - (cx - view.x) / factor, y: cy - (cy - view.y) / factor, w, h});
  };

  const fitToUsers = () => {
    if (placed.length === 0) return animateTo(BASE);
    const xs = placed.map(pin => pin.x);
    const ys = placed.map(pin => pin.y);
    const pad = 14;
    const w = Math.max(Math.max(...xs) - Math.min(...xs) + pad * 2, (Math.max(...ys) - Math.min(...ys) + pad * 2) * (BASE.w / BASE.h), 40);
    const h = w * (BASE.h / BASE.w);
    animateTo({x: (Math.min(...xs) + Math.max(...xs)) / 2 - w / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 - h / 2, w, h});
  };

  const toMap = (clientX: number, clientY: number): {x: number; y: number} | null => {
    const matrix = svgRef.current?.getScreenCTM();
    if (!matrix) return null;
    const point = new DOMPoint(clientX, clientY).matrixTransform(matrix.inverse());
    return {x: point.x, y: point.y};
  };

  const place = useCallback((code: string | null) => {
    setActive(code);
    const pin = code ? placed.find(item => item.code === code) : null;
    const matrix = svgRef.current?.getScreenCTM();
    const box = boxRef.current;
    if (!pin || !matrix || !box) return setTip(null);
    const point = new DOMPoint(pin.x, pin.y).matrixTransform(matrix);
    const rect = box.getBoundingClientRect();
    const left = point.x - rect.left;
    setTip({left, top: point.y - rect.top, flip: left > rect.width / 2});
  }, [placed]);

  // Keep the tooltip on its pin while the view moves.
  useEffect(() => { if (active) place(active); }, [view, active, place]);

  const nearest = (clientX: number, clientY: number): string | null => {
    const point = toMap(clientX, clientY);
    if (!point) return null;
    let best: string | null = null;
    let bestDistance = Infinity;
    for (const pin of placed) {
      const distance = Math.hypot(pin.x - point.x, pin.y - point.y) - radius(pin.size);
      if (distance < bestDistance) { best = pin.code; bestDistance = distance; }
    }
    // About 24px on screen, whatever the zoom.
    const reach = (12 / (svgRef.current?.getBoundingClientRect().width || 1)) * view.w;
    return bestDistance <= reach ? best : null;
  };

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    drag.current = {x: event.clientX, y: event.clientY, view, moved: false};
  };
  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    const start = drag.current;
    if (start && zoom > 1.01) {
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      if (!start.moved && Math.hypot(dx, dy) > 4) {
        start.moved = true;
        setDragging(true);
        svgRef.current?.setPointerCapture(event.pointerId);
        place(null);
      }
      if (start.moved) {
        const rect = svgRef.current?.getBoundingClientRect();
        if (!rect) return;
        const scale = Math.max(start.view.w / rect.width, start.view.h / rect.height);
        setView(clampView({...start.view, x: start.view.x - dx * scale, y: start.view.y - dy * scale}));
        return;
      }
    }
    const code = nearest(event.clientX, event.clientY);
    if (code !== active) place(code);
  };
  const onPointerUp = (event: ReactPointerEvent<SVGSVGElement>) => {
    const start = drag.current;
    drag.current = null;
    setDragging(false);
    if (start?.moved) return;
    const code = nearest(event.clientX, event.clientY);
    if (code) open(code);
  };

  const open = (code: string) => router.push(`/admin/mapping?countryCode=${encodeURIComponent(code)}`);

  const onKeyDown = (event: KeyboardEvent<SVGSVGElement>) => {
    if (event.key === '+' || event.key === '=') { event.preventDefault(); return zoomAt(1.6); }
    if (event.key === '-' || event.key === '_') { event.preventDefault(); return zoomAt(1 / 1.6); }
    if (event.key === '0') { event.preventDefault(); return animateTo(BASE); }
    if (placed.length === 0) return;
    const index = active ? placed.findIndex(pin => pin.code === active) : -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') { event.preventDefault(); place(placed[(index + 1) % placed.length].code); }
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') { event.preventDefault(); place(placed[(index - 1 + placed.length) % placed.length].code); }
    else if (event.key === 'Escape') place(null);
    else if ((event.key === 'Enter' || event.key === ' ') && active) { event.preventDefault(); open(active); }
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void boxRef.current?.requestFullscreen?.();
  };

  const interactive = placed.length > 0;
  const stroke = 0.35 / zoom;
  const controls = [
    {label: 'Zoom in', icon: Plus, onClick: () => zoomAt(1.6), disabled: zoom >= MAX_ZOOM - 0.01},
    {label: 'Zoom out', icon: Minus, onClick: () => zoomAt(1 / 1.6), disabled: zoom <= 1.01},
    {label: interactive ? 'Fit to users' : 'Reset view', icon: LocateFixed, onClick: fitToUsers, disabled: false},
    {label: fullscreen ? 'Exit full screen' : 'Full screen', icon: fullscreen ? Minimize2 : Maximize2, onClick: toggleFullscreen, disabled: false},
  ];

  return (
    <div ref={boxRef} className="relative h-full w-full overflow-hidden bg-[#041326]">
      <svg
        ref={svgRef}
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        role="img"
        aria-label={`${label}${interactive ? ' Arrow keys step through countries, Enter opens one on the Mapping page, plus and minus zoom.' : ''}`}
        tabIndex={0}
        preserveAspectRatio="xMidYMid meet"
        className={`h-full w-full touch-none select-none outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-violet-400 ${dragging ? 'cursor-grabbing' : current ? 'cursor-pointer' : zoom > 1.01 ? 'cursor-grab' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => { if (!drag.current) place(null); }}
        onDoubleClick={event => { const point = toMap(event.clientX, event.clientY); if (point) zoomAt(2, point.x, point.y); }}
        onKeyDown={onKeyDown}
        onBlur={() => place(null)}>
        <defs>
          <pattern id="admin-map-dots" width="2.2" height="2.2" patternUnits="userSpaceOnUse">
            <circle cx="1.1" cy="1.1" r=".62" fill="#3b82f6" opacity=".75" />
          </pattern>
          <radialGradient id="admin-map-glow" cx="50%" cy="45%" r="65%">
            <stop offset="0" stopColor="#1d4ed8" stopOpacity=".2" />
            <stop offset="1" stopColor="#1d4ed8" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="admin-pin-glow">
            <stop offset="0" stopColor={PIN} stopOpacity=".45" />
            <stop offset="1" stopColor={PIN} stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect x="-10" y="-10" width="380" height="200" fill="url(#admin-map-glow)" />
        {/* Graticule every 30°: recessive, for orientation only. */}
        <g stroke="#16466b" strokeWidth={stroke} opacity=".45">
          {Array.from({length: 13}, (_, i) => <line key={`m${i}`} x1={i * 30} x2={i * 30} y1="0" y2="180" />)}
          {Array.from({length: 7}, (_, i) => <line key={`p${i}`} x1="0" x2="360" y1={i * 30} y2={i * 30} />)}
        </g>
        {shapes.length > 0 ? (
          <g>
            {shapes.map(shape => {
              const users = usersByCode.get(shape.code) ?? 0;
              const on = current?.code === shape.code;
              return (
                <path
                  key={`${shape.code}-${shape.name}`}
                  d={shape.d}
                  fill={users > 0 ? PIN : 'url(#admin-map-dots)'}
                  fillOpacity={users > 0 ? (on ? 0.5 : 0.14 + 0.26 * Math.sqrt(users / max)) : 1}
                  stroke={on ? PIN_ACTIVE : '#1e5a8a'}
                  strokeWidth={on ? stroke * 2.4 : stroke}
                  strokeOpacity={on ? 0.9 : 0.55}
                />
              );
            })}
          </g>
        ) : (
          <path d={LAND_PATH} fill="url(#admin-map-dots)" />
        )}
        {[...placed].reverse().map(pin => {
          const on = pin.code === active;
          const r = radius(pin.size);
          return (
            <g key={pin.code} opacity={current && !on ? 0.5 : 1} className="motion-safe:transition-opacity">
              <circle cx={pin.x} cy={pin.y} r={r * 3} fill="url(#admin-pin-glow)" />
              {on ? <circle cx={pin.x} cy={pin.y} r={r + 2.6 / zoom} fill="none" stroke={PIN_ACTIVE} strokeOpacity=".7" strokeWidth={0.6 / zoom} /> : null}
              <circle cx={pin.x} cy={pin.y} r={r} fill={on ? PIN_ACTIVE : PIN} stroke={SURFACE} strokeWidth={0.7 / zoom} />
            </g>
          );
        })}
        {/* The busiest country breathes gently so the eye finds the map's centre of gravity. */}
        {placed[0] ? (
          <circle cx={placed[0].x} cy={placed[0].y} r={radius(placed[0].size)} fill="none" stroke={PIN} strokeWidth={0.7 / zoom} pointerEvents="none" className="origin-center motion-safe:animate-ping [transform-box:fill-box]" />
        ) : null}
      </svg>

      <div className="absolute right-2 top-2 flex flex-col overflow-hidden rounded-lg border border-[#20527a] bg-[#071c31]/90 shadow-lg backdrop-blur-sm">
        {controls.map(control => (
          <button
            key={control.label}
            type="button"
            onClick={control.onClick}
            disabled={control.disabled}
            aria-label={control.label}
            title={control.label}
            className="grid h-8 w-8 place-items-center border-b border-[#20527a] text-slate-200 last:border-b-0 hover:bg-[#123958] disabled:opacity-35 disabled:hover:bg-transparent">
            <control.icon aria-hidden="true" className="h-4 w-4" />
          </button>
        ))}
      </div>

      {current && tip ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-20 whitespace-nowrap rounded-lg border border-[#244a6e] bg-[#0b2138]/95 px-2.5 py-1.5 text-[11px] shadow-xl backdrop-blur-sm"
          style={{left: tip.left, top: tip.top, transform: `translate(${tip.flip ? 'calc(-100% - 12px)' : '12px'}, -50%)`}}>
          <p className="font-semibold text-slate-100">{flag(current.code)} {current.name}</p>
          <p className="flex items-baseline gap-1.5">
            <strong className="text-sm tabular-nums text-white">{current.users.toLocaleString('en-US')}</strong>
            <span className="text-slate-400">{current.users === 1 ? 'user' : 'users'} · {total > 0 ? Math.round((current.users / total) * 1000) / 10 : 0}% of placed users</span>
          </p>
          {current.region ? <p className="text-[10px] text-slate-400">{current.region}</p> : null}
          <p className="text-[10px] text-sky-300">Click to open on the map</p>
        </div>
      ) : null}
      <p aria-live="polite" className="sr-only">{current ? `${current.name}: ${current.users} users` : ''}</p>
    </div>
  );
}
