'use client';

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ArrowRight, BarChart3, Calendar, Download, Globe, Info, Lightbulb, Minus, Search, ShieldCheck, TrendingUp, Users, TriangleAlert} from 'lucide-react';
import AdminShell from '@/components/admin/admin-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import {readGeoScope, geoQuery, withGeo, type GeoScope} from '@/lib/geo-scope';
import u from '../users/users.module.css';
import s from './mapping.module.css';

type Country = {code: string; name: string; region: string; lat: number; lng: number; users: number; value: number; share: number; newInPeriod: number; verifiedRate: number; growth: number | null};
type Region = {code: string; name: string; users: number; value: number; share: number; newInPeriod: number; growth: number | null; verifiedRate: number; mfaRate: number; coverage: {staffed: boolean; hoursWeekly: number; note: string | null} | null};
type Insight = {type: string; tone: 'good' | 'warn' | 'info'; title: string; detail: string; action: string | null; region?: string};
type Data = {
  from: string;
  to: string;
  metric: string;
  granularity: string;
  filters: {status: string; plan: string; plans: string[]};
  scope: {countryCode: string; regionCode: string};
  summary: {thisMonth: number; lastMonth: number; monthGrowth: number | null; users: number; countries: number; newInPeriod: number; previousNew: number; newGrowth: number | null; verifiedRate: number; mfaRate: number; unrecognized: number};
  regions: Region[];
  reportRegions: Region[];
  countries: Country[];
  trend: {date: string; registrations: number}[];
  insights: Insight[];
};
const METRICS: [string, string][] = [['users', 'Users'], ['newRegistrations', 'New Registrations'], ['verified', 'Verified'], ['plans', 'Plans']];
const METRIC_LABEL: Record<string, string> = {users: 'Users', newRegistrations: 'New registrations', verified: 'Verified accounts', plans: 'Paid-plan accounts'};
const SCALE = ['#cfe3fb', '#9ec7f5', '#5aa8f2', '#1f78d4', '#0b3f8a'];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const flag = (code: string) => String.fromCodePoint(...code.split('').map(c => 0x1f1a5 + c.charCodeAt(0)));
const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}K` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n));
const growthText = (g: number | null) => (g === null ? '—' : `${g > 0 ? '↑' : g < 0 ? '↓' : ''} ${Math.abs(g)}%`);

async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`/api/operations/${path}`, {method, headers: body === undefined ? undefined : {'Content-Type': 'application/json'}, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store'});
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fadmin%2Fmapping');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok) throw new Error(result.error || (response.status === 403 ? 'Administrator access is required.' : 'Unable to complete the operation.'));
  return result;
}

function WorldMap({countries, regions, metric, focus, selected, onCountry, onRegion}: {countries: Country[]; regions: Region[]; metric: string; focus: string; selected: GeoScope; onCountry: (code: string) => void; onRegion: (code: string) => void}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<import('leaflet').Map | null>(null);
  const layer = useRef<import('leaflet').LayerGroup | null>(null);
  const lib = useRef<typeof import('leaflet') | null>(null);
  const [ready, setReady] = useState(false);
  const [boundaries, setBoundaries] = useState<import('geojson').FeatureCollection | null>(null);
  const [boundaryError, setBoundaryError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/maps/countries-110m.geojson', {signal: controller.signal})
      .then(response => { if (!response.ok) throw new Error('Boundary data unavailable'); return response.json(); })
      .then(setBoundaries)
      .catch(error => { if (error.name !== 'AbortError') setBoundaryError(true); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    let cancelled = false;
    void import('leaflet').then(L => {
      if (cancelled || !box.current || map.current) return;
      lib.current = L;
      const m = L.map(box.current, {center: [22, 12], zoom: 2, minZoom: 2, maxZoom: 6, worldCopyJump: true, attributionControl: false, scrollWheelZoom: false});
      L.control.attribution({prefix: false}).addAttribution('Boundaries: <a href="https://www.naturalearthdata.com/">Natural Earth</a> · Aggregated by country').addTo(m);
      layer.current = L.layerGroup().addTo(m);
      map.current = m;
      setReady(true);
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
  }, []);
  useEffect(() => {
    const L = lib.current;
    if (!ready || !L || !layer.current) return;
    layer.current.clearLayers();
    const max = Math.max(...countries.map(c => c.value), 1);
    if (boundaries) L.geoJSON(boundaries, {
      style: feature => {
        const country = countries.find(c => c.code === feature?.properties?.code);
        const value = country?.value || 0;
        return {color: selected.countryCode === feature?.properties?.code ? '#0866e8' : '#fff', weight: selected.countryCode === feature?.properties?.code ? 2.5 : 0.7,
          fillColor: value ? SCALE[Math.min(SCALE.length - 1, Math.floor(Math.sqrt(value / max) * SCALE.length))] : '#e3eaf3', fillOpacity: 0.9};
      },
      onEachFeature: (feature, polygon) => {
        const country = countries.find(c => c.code === feature.properties?.code);
        const label = `${feature.properties?.name}: ${(country?.value || 0).toLocaleString()} ${METRIC_LABEL[metric].toLowerCase()}`;
        const tooltip = document.createElement('span');
        tooltip.textContent = label;
        polygon.bindTooltip(tooltip);
        if (/^[A-Z]{2}$/.test(feature.properties?.code || '')) {
          polygon.on('click', () => onCountry(feature.properties!.code));
          polygon.on('add', () => {
            const element = (polygon as import('leaflet').Path).getElement();
            if (!element) return;
            element.setAttribute('tabindex', '0');
            element.setAttribute('role', 'button');
            element.setAttribute('aria-label', label);
            element.addEventListener('keydown', (event: Event) => {
              const key = (event as KeyboardEvent).key;
              if (key === 'Enter' || key === ' ') { event.preventDefault(); onCountry(feature.properties!.code); }
            });
          });
        }
      },
    }).addTo(layer.current);
    countries
      .filter(c => c.value > 0)
      .forEach(c => {
        const level = Math.min(SCALE.length - 1, Math.floor(Math.sqrt(c.value / max) * SCALE.length));
        const radius = 6 + Math.sqrt(c.value / max) * 20;
        const chosen = selected.countryCode === c.code;
        const marker = L.circleMarker([c.lat, c.lng], {radius, color: chosen ? '#e5483b' : '#fff', weight: chosen ? 3 : 2, fillColor: SCALE[level], fillOpacity: 0.85});
        marker.on('click', () => onCountry(c.code));
        marker.bindTooltip(`<b>${c.name}</b><br/>${c.value.toLocaleString()} ${METRIC_LABEL[metric].toLowerCase()} (${c.share}% of users)`, {direction: 'top'});
        marker.addTo(layer.current!);
        L.marker([c.lat, c.lng], {interactive: false, icon: L.divIcon({className: s.bubbleLabel, html: compact(c.value), iconSize: [40, 16], iconAnchor: [20, 8]})}).addTo(layer.current!);
      });
    // Region call-outs sit at the user-weighted centre of their countries.
    regions
      .filter(r => r.code !== 'OTHER' && r.users > 0)
      .forEach(r => {
        const members = countries.filter(c => c.region === r.code);
        const w = members.reduce((n, c) => n + c.users, 0);
        if (!w) return;
        const lat = members.reduce((n, c) => n + c.lat * c.users, 0) / w;
        const lng = members.reduce((n, c) => n + c.lng * c.users, 0) / w;
        const chosen = selected.regionCode === r.code && !selected.countryCode;
        const el = document.createElement('button');
        el.type = 'button';
        el.className = chosen ? `${s.callout} ${s.calloutOn}` : s.callout;
        el.innerHTML = `<b></b><span></span>`;
        el.querySelector('b')!.textContent = r.name;
        el.querySelector('span')!.textContent = `${r.users.toLocaleString()} user${r.users === 1 ? "" : "s"} (${r.share}%)`;
        el.addEventListener('click', () => onRegion(r.code));
        L.marker([lat + 7, lng], {icon: L.divIcon({className: s.calloutWrap, html: el, iconSize: [0, 0]}), zIndexOffset: 500}).addTo(layer.current!);
      });
  }, [ready, boundaries, countries, regions, metric, selected, onCountry, onRegion]);
  useEffect(() => {
    const c = countries.find(item => item.code === focus);
    if (ready && c && map.current) map.current.flyTo([c.lat, c.lng], 4, {duration: 0.8});
  }, [focus, ready, countries]);
  return (
    <div className={s.mapWrap}>
      <div ref={box} className={s.map} role="region" aria-label="World map of registered accounts by country" />
      <div className={s.legend}>
        <b>{METRIC_LABEL[metric]} (by country)</b>
        <div><span><i style={{background: '#e3eaf3'}} />Zero / no metric value</span>{SCALE.map((c, i) => <span key={c}><i style={{background: c}} />{['Lowest', '', '', '', 'Highest'][i]}</span>)}</div>
      </div>
      {boundaryError ? <div role="status">Country shading unavailable. Country totals and region markers remain available.</div> : null}
      <div className={s.mapNote}><Info size={11} /> Aggregated by country. No individual data or precise locations are shown.</div>
    </div>
  );
}

function Trend({points}: {points: Data['trend']}) {
  const max = Math.max(...points.map(p => p.registrations), 3);
  const x = (i: number) => 38 + (i / Math.max(points.length - 1, 1)) * 330;
  const y = (v: number) => 110 - (v / max) * 90;
  const line = points.map((p, i) => `${x(i)},${y(p.registrations)}`).join(' ');
  const every = Math.max(1, Math.ceil(points.length / 7));
  return (
    <svg viewBox="0 0 390 150" className={s.chart} role="img" aria-label="Registrations over time">
      {[0, 1, 2, 3].map(i => (
        <g key={i}>
          <line x1="38" x2="368" y1={110 - i * 30} y2={110 - i * 30} stroke="#e3eaf2" />
          <text x="32" y={114 - i * 30} textAnchor="end" fontSize="9.5" fill="#71819b">{Math.round((max / 3) * i)}</text>
        </g>
      ))}
      <polygon points={`38,110 ${line} 368,110`} fill="#2196f3" opacity="0.12" />
      <polyline points={line} fill="none" stroke="#0866e8" strokeWidth="2" />
      {points.map((p, i) => <circle key={p.date} cx={x(i)} cy={y(p.registrations)} r="2.5" fill="#0866e8"><title>{`${p.date}: ${p.registrations}`}</title></circle>)}
      {points.map((p, i) => (i % every === 0 ? <text key={p.date} x={x(i)} y="130" textAnchor="middle" fontSize="9.5" fill="#71819b">{new Date(`${p.date}T00:00:00Z`).toLocaleDateString(undefined, {month: 'short', day: points.length > 14 ? undefined : 'numeric', timeZone: 'UTC'})}</text> : null))}
    </svg>
  );
}

export default function MappingPage() {
  const today = new Date();
  const [me, setMe] = useState<{name: string} | null>(null);
  const [from, setFrom] = useState(iso(new Date(today.getTime() - 364 * 86400000)));
  const [to, setTo] = useState(iso(today));
  const [status, setStatus] = useState('');
  const [plan, setPlan] = useState('');
  const [metric, setMetric] = useState('users');
  const [granularity, setGranularity] = useState('month');
  const [focus, setFocus] = useState('');
  const [scope, setScope] = useState<GeoScope>({countryCode: '', regionCode: ''});
  const [urlRead, setUrlRead] = useState(false);
  useEffect(() => {
    // Filters travel in the address so links from other pages and back keep the same scope.
    const q = new URLSearchParams(window.location.search);
    setScope(readGeoScope());
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.get('from') || '')) setFrom(q.get('from')!);
    if (/^\d{4}-\d{2}-\d{2}$/.test(q.get('to') || '')) setTo(q.get('to')!);
    if (['active', 'suspended'].includes(q.get('accountStatus') || '')) setStatus(q.get('accountStatus')!);
    if (q.get('planCode')) setPlan(q.get('planCode')!);
    if (METRICS.some(([key]) => key === q.get('metric'))) setMetric(q.get('metric')!);
    setUrlRead(true);
  }, []);
  useEffect(() => {
    if (!urlRead) return;
    const q = new URLSearchParams({from, to, metric});
    if (status) q.set('accountStatus', status);
    if (plan) q.set('planCode', plan);
    const g = geoQuery(scope);
    window.history.replaceState(null, '', `/admin/mapping?${q}${g ? `&${g}` : ''}`);
  }, [urlRead, from, to, status, plan, metric, scope]);
  const pickCountry = useCallback((code: string) => setScope(current => (current.countryCode === code ? {countryCode: '', regionCode: ''} : {countryCode: code, regionCode: ''})), []);
  const pickRegion = useCallback((code: string) => setScope(current => (current.regionCode === code && !current.countryCode ? {countryCode: '', regionCode: ''} : {countryCode: '', regionCode: code})), []);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [dialog, setDialog] = useState<'coverage' | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(''), 6000);
  }, []);
  const loadVersion = useRef(0);
  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    try {
      const params = new URLSearchParams({from, to, metric, granularity});
      if (status) params.set('status', status);
      if (plan) params.set('plan', plan);
      const g = geoQuery(scope);
      if (g) g.split('&').forEach(pair => params.set(pair.split('=')[0], pair.split('=')[1]));
      const [result, regions, trends, insights, coverage, summary] = await Promise.all([
        api(`global-user-map/countries?${params}`), api(`global-user-map/regions?${params}`),
        api(`global-user-map/trends?${params}`), api(`global-user-map/insights?${params}`),
        api(`global-user-map/support-coverage?${params}`), api('summary'),
      ]);
      result.regions = regions.regions.map((region: Region) => ({...region, coverage: coverage.coverage.find((item: Region) => item.code === region.code)?.coverage ?? null}));
      result.trend = trends.trend;
      result.insights = insights.insights;
      if (version !== loadVersion.current) return;
      setData(result);
      setMe({name: summary.user?.name || 'Administrator'});
      setError('');
    } catch (e) {
      if (version === loadVersion.current) setError(e instanceof Error ? e.message : 'Unable to load the map.');
    }
  }, [from, to, status, plan, metric, granularity, scope]);
  useEffect(() => {
    if (urlRead) void load();
  }, [load, urlRead]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === 'Escape' && setDialog(null);
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  function exportCsv() {
    if (!data) return;
    const q = (v: string | number | null) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const selectedCountries = data.countries.filter(c => scope.countryCode ? c.code === scope.countryCode : scope.regionCode ? c.region === scope.regionCode : true);
    const rows = [['Country', 'Region', 'Users', 'Share %', 'New in period', 'Verified %'].map(q).join(','), ...selectedCountries.map(c => [c.name, c.region, c.users, c.share, c.newInPeriod, c.verifiedRate].map(q).join(','))];
    const url = URL.createObjectURL(new Blob([rows.join('\n')], {type: 'text/csv'}));
    const a = document.createElement('a');
    a.href = url;
    a.download = `global-user-map-${data.from}-to-${data.to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify('Exported country totals only. No individual accounts are included.');
  }
  async function saveCoverage(code: string, staffed: boolean, hours: number, note: string) {
    setBusy(true);
    setFormError('');
    try {
      await api(`geo-coverage/${code}`, 'PUT', {staffed, hoursWeekly: hours, note: note || undefined});
      notify('Coverage saved and recorded in the audit trail.');
      setDialog(null);
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to save.');
    } finally {
      setBusy(false);
    }
  }

  const sm = data?.summary;
  const countries = useMemo(() => data?.countries ?? [], [data]);
  const scopedCountries = countries.filter(country => scope.countryCode ? country.code === scope.countryCode : scope.regionCode ? country.region === scope.regionCode : true);
  const top = showAll ? scopedCountries : scopedCountries.slice(0, 10);
  const peak = Math.max(...(data?.trend.map(p => p.registrations) ?? [0]), 0);

  return (
    <AdminShell active="mapping" adminName={me?.name || 'Administrator'} adminRole={me ? 'Admin' : 'Verifying access'} alerts={data?.insights.filter(i => i.tone === 'warn').length ?? 0} searchLabel="Search users, files, teams, or settings…" onBell={() => notify(data?.insights.length ? `${data.insights.length} recommendation${data.insights.length === 1 ? '' : 's'} below.` : 'No new notifications.')}>
      <div className={u.page}>
        <div className={s.head}>
          <div className={u.heading} style={{marginBottom: 0}}><div><h1>Global User Map</h1><p>Explore registered accounts by country and region</p></div></div>
          <div className={s.filters}>
            <span className={s.dates}><Calendar size={15} /><input type="date" aria-label="From date" value={from} max={to} onChange={e => e.target.value && setFrom(e.target.value)} /> – <input type="date" aria-label="To date" value={to} min={from} max={iso(today)} onChange={e => e.target.value && setTo(e.target.value)} /></span>
            <select className={s.control} aria-label="Account status" value={status} onChange={e => setStatus(e.target.value)}><option value="">All Account Statuses</option><option value="active">Active</option><option value="suspended">Suspended</option></select>
            <select className={s.control} aria-label="Plan" value={plan} onChange={e => setPlan(e.target.value)}><option value="">All Plans</option>{(data?.filters.plans ?? []).map(p => <option key={p} value={p}>{p}</option>)}</select>
            <button className={`${u.btn} ${u.primary}`} style={{height: 32, fontSize: 12, padding: '0 12px'}} disabled={!data} onClick={exportCsv}><Download size={16} /> Export Map Data</button>
          </div>
        </div>
        {error ? <div className={u.error} role="alert">{error} <button className={u.link} onClick={() => void load()}>Retry</button></div> : null}

        <div className={s.kpis}>
          <div className={`${u.card} ${s.kpi}`}><span className={s.kpiIcon} style={{background: '#e3efff', color: '#0a56c2'}}><Users size={20} /></span><div><span>Registered Users</span><b>{sm ? sm.users.toLocaleString() : '—'}</b><small>{sm ? `${sm.newInPeriod.toLocaleString()} joined in the period` : ''}</small></div></div>
          <div className={`${u.card} ${s.kpi}`}><span className={s.kpiIcon} style={{background: '#dff3f6', color: '#0b7d96'}}><Globe size={20} /></span><div><span>Countries Reached</span><b>{sm?.countries ?? '—'}</b><small>{sm?.unrecognized ? `${sm.unrecognized} accounts with no recognized country` : 'Recognized from registration'}</small></div></div>
          <div className={`${u.card} ${s.kpi}`}><span className={s.kpiIcon} style={{background: '#e3efff', color: '#0a56c2'}}><BarChart3 size={20} /></span><div><span>New This Month</span><b>{sm ? sm.thisMonth.toLocaleString() : '—'}</b><small className={sm?.monthGrowth != null && sm.monthGrowth >= 0 ? s.good : s.bad}>{sm?.monthGrowth == null ? 'No earlier month to compare' : `${growthText(sm.monthGrowth)} vs last month`}</small></div></div>
          <div className={`${u.card} ${s.kpi}`}><span className={s.kpiIcon} style={{background: '#dcf5ea', color: '#0a8a62'}}><ShieldCheck size={20} /></span><div><span>Verified Accounts</span><b>{sm ? `${Math.round(sm.verifiedRate)}%` : '—'}</b><small>Email-verified</small></div></div>
        </div>

        <section className={`${u.card} ${s.mapCard}`} aria-label="Map">
          <div className={s.mapHead}>
            <div className={s.tabs} role="tablist">{METRICS.map(([key, label]) => <button key={key} role="tab" aria-selected={metric === key} onClick={() => setMetric(key)}>{label}</button>)}</div>
            <label className={s.searchBox}><Search size={15} /><select aria-label="Find a country" value={focus} onChange={e => { setFocus(e.target.value); if (e.target.value) pickCountry(e.target.value); }}><option value="">Search for a country…</option>{countries.map(c => <option key={c.code} value={c.code}>{c.name}</option>)}</select></label>
          </div>
          <WorldMap countries={countries} regions={data?.regions ?? []} metric={metric} focus={focus} selected={scope} onCountry={pickCountry} onRegion={pickRegion} />
          {scope.countryCode || scope.regionCode ? (
            <div className={s.drill} role="status">
              <span><Globe size={16} /> <b>{scope.countryCode ? countries.find(c => c.code === scope.countryCode)?.name ?? scope.countryCode : data?.regions.find(r => r.code === scope.regionCode)?.name ?? scope.regionCode}</b> selected. The figures below are filtered to it.</span>
              <a href={withGeo('/admin/users', scope)}>Open Users &amp; Teams</a>
              <a href={withGeo('/admin/support', scope)}>Open Support Tickets</a>
              <button onClick={() => setScope({countryCode: '', regionCode: ''})}>Clear selection</button>
              {[['security', 'Security Center'], ['devices', 'Devices & Sessions'], ['storage', 'Storage & Plans'], ['files', 'Files & Sharing'], ['billing', 'Billing'], ['audit', 'Audit Logs']].map(([path, label]) => <a key={path} href={withGeo(`/admin/${path}`, scope)}>{label}</a>)}
              <small>Based on account registration country. Policies and plan definitions apply globally.</small>
            </div>
          ) : null}
        </section>

        <div className={s.row}>
          <section className={`${u.card} ${s.panel}`} aria-label="Featured insights">
            <h2>Featured Insights &amp; Recommendations</h2>
            <div className={s.insights}>
              {(data?.insights ?? []).map(item => (
                <div key={item.title} className={`${s.insight} ${s['t' + item.tone]}`}>
                  <span className={s.insightIcon}>{item.type === 'growth' ? <TrendingUp size={22} /> : item.type === 'security' ? <ShieldCheck size={22} /> : item.type === 'coverage' ? <TriangleAlert size={22} /> : <Lightbulb size={22} />}</span>
                  <span><b>{item.title}</b><small>{item.detail}</small>
                    {item.type === 'coverage' ? <button className={s.linkBtn} onClick={() => { setFormError(''); setDialog('coverage'); }}>{item.action} <ArrowRight size={13} /></button> : null}
                    {item.type === 'security' ? <a className={s.linkBtn} href={withGeo('/admin/security', scope)}>{item.action} <ArrowRight size={13} /></a> : null}
                    {item.type === 'growth' ? <button className={s.linkBtn} onClick={() => { setFormError(''); setDialog('coverage'); }}>{item.action} <ArrowRight size={13} /></button> : null}
                    {item.type === 'onboarding' ? <a className={s.linkBtn} href={withGeo('/admin/users', scope.countryCode || scope.regionCode ? scope : {countryCode: '', regionCode: item.region || ''})}>View accounts <ArrowRight size={13} /></a> : null}
                  </span>
                </div>
              ))}
              {data && !data.insights.length ? <div className={u.empty}>No recommendations right now.</div> : null}
            </div>
            <p className={s.note}>Recommendations are rule-based checks on the aggregates (growth, coverage, verification, MFA). They are not machine-learning predictions.</p>
          </section>

          <section className={`${u.card} ${s.panel}`} aria-label="Top countries">
            <div className={s.panelHead}><h2>Top Countries</h2><button className={s.linkBtn} onClick={() => setShowAll(!showAll)}>{showAll ? 'Show top 10' : 'View All Countries'} <ArrowRight size={13} /></button></div>
            <div className={s.tableWrap}>
              <table className={s.table}>
                <thead><tr><th>#</th><th>Country</th><th>Users</th><th>New in Period</th><th>Verified Rate</th><th>Trend</th></tr></thead>
                <tbody>
                  {top.map((c, i) => (
                    <tr key={c.code} onClick={() => { setFocus(c.code); pickCountry(c.code); }} style={{cursor: 'pointer', background: scope.countryCode === c.code ? '#e8f1ff' : undefined}}>
                      <td>{i + 1}</td><td><span aria-hidden="true">{flag(c.code)}</span> {c.name}</td><td>{c.users.toLocaleString()}</td><td>{c.newInPeriod}</td><td>{Math.round(c.verifiedRate)}%</td>
                      <td className={c.growth == null ? s.muted : c.growth > 0 ? s.good : c.growth < 0 ? s.bad : s.muted}>{c.growth == null ? <Minus size={14} /> : growthText(c.growth)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {data && !scopedCountries.length ? <div className={u.empty}>No recorded accounts for this selection.</div> : null}
            </div>
          </section>

          <div className={s.stack}>
            <section className={`${u.card} ${s.panel}`} aria-label="Registrations over time">
              <div className={s.panelHead}><h2>Registrations Over Time</h2><select className={s.control} aria-label="Granularity" value={granularity} onChange={e => setGranularity(e.target.value)}><option value="month">Monthly</option><option value="week">Weekly</option><option value="day">Daily</option></select></div>
              {data ? <Trend points={data.trend} /> : null}
              <p className={s.note}>Peak: {peak} registration{peak === 1 ? '' : 's'} in one {granularity}.</p>
            </section>
            <section className={`${u.card} ${s.panel}`} aria-label="Regional support coverage">
              <div className={s.panelHead}><h2>Regional Support Coverage</h2><button className={s.linkBtn} onClick={() => { setFormError(''); setDialog('coverage'); }}>Manage Coverage <ArrowRight size={13} /></button></div>
              <div className={s.tableWrap}>
                <table className={s.table}>
                  <thead><tr><th>Region</th><th>Users</th><th>% of Total</th><th>Support Coverage</th><th>Status</th></tr></thead>
                  <tbody>
                    {(data?.reportRegions ?? []).filter(r => r.code !== 'OTHER').map(r => {
                      const ok = r.coverage?.staffed;
                      const tone = ok ? s.pGreen : r.share >= 5 ? s.pAmber : s.pGray;
                      return (
                        <tr key={r.code}>
                          <td>{r.name}</td><td>{r.users.toLocaleString()}</td><td>{r.share}%</td>
                          <td><i className={s.dot} style={{background: ok ? '#12ad6a' : '#f3a500'}} />{ok ? `Staffed · ${r.coverage?.hoursWeekly} h/week` : 'Not recorded'}</td>
                          <td><span className={`${s.pill} ${tone}`}>{ok ? 'Covered' : r.share >= 5 ? 'Needs attention' : 'Monitor'}</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </div>
      </div>

      {toast ? <div className={u.toast} role="status">{toast}</div> : null}
      {dialog === 'coverage' && data ? (
        <div className={u.scrim} onClick={() => !busy && setDialog(null)}>
          <div className={u.dialog} style={{width: 'min(560px, 100%)'}} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={containDialogFocus} onClick={e => e.stopPropagation()}>
            <form className={s.form} onSubmit={e => { e.preventDefault(); const f = new FormData(e.currentTarget); void saveCoverage(String(f.get('region')), f.get('staffed') === 'yes', Number(f.get('hours') || 0), String(f.get('note') || '').trim()); }}>
              <h2 id="dialog-title" style={{margin: 0}}>Manage support coverage</h2>
              <p style={{margin: 0}}>Record whether a region has staffed support and for how many hours a week. This feeds the coverage status and recommendations. It does not change anyone&apos;s schedule.</p>
              <label>Region<select className={s.control} name="region" defaultValue={data.regions.find(r => r.code !== 'OTHER')?.code}>{data.regions.filter(r => r.code !== 'OTHER').map(r => <option key={r.code} value={r.code}>{r.name} · {r.users.toLocaleString()} users</option>)}</select></label>
              <label>Staffed support<select className={s.control} name="staffed" defaultValue="yes"><option value="yes">Yes, staffed</option><option value="no">No staffed coverage</option></select></label>
              <label>Weekly staffed hours<input className={s.control} name="hours" type="number" min={0} max={168} defaultValue={40} /></label>
              <label>Note (optional)<input className={s.control} name="note" maxLength={200} /></label>
              {formError ? <div className={u.error} role="alert">{formError}</div> : null}
              <div className={u.dialogActions}><button type="button" className={u.btn} disabled={busy} onClick={() => setDialog(null)}>Cancel</button><button className={`${u.btn} ${u.primary}`} disabled={busy}>{busy ? 'Saving…' : 'Save coverage'}</button></div>
            </form>
          </div>
        </div>
      ) : null}
    </AdminShell>
  );
}
