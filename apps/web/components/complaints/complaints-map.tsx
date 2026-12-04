'use client';

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ArrowRight, Flag, GitBranch, RefreshCw, TriangleAlert, UserCheck, X} from 'lucide-react';
import {containDialogFocus} from '@/lib/dialog-focus';
import s from './complaints-map.module.css';

type Country = {
  code: string;
  name: string;
  region: string;
  regionName: string;
  lat: number;
  lng: number;
  total: number;
  open: number;
  escalated: number;
  unassigned: number;
  resolved: number;
  avgAgeHours: number;
  topCategories: {name: string; count: number}[];
};
type Overview = {
  days: number;
  category: string;
  categories: string[];
  totals: {total: number; open: number; escalated: number; unassigned: number; unlocated: number; countries: number};
  countries: Country[];
  noCountry: Country | null;
  scope: 'admin' | 'staff';
};
type Case = {
  id: string;
  reference: string;
  subject: string;
  category: string;
  status: string;
  priority: string;
  resolved: boolean;
  escalated: boolean;
  assigneeId: string | null;
  assigneeName: string | null;
  ageHours: number;
  customer: string;
};
type CaseList = {countryCode: string; total: number; cases: Case[]; agents: {id: string; name: string}[]; me: string; admin: boolean};
type Trace = {id: string; reference: string; subject: string; status: string; currentOwner: string | null; escalated: boolean; steps: {at: string; action: string; by: string; note: string | null}[]};
type Metric = 'open' | 'escalated' | 'unassigned' | 'total';

const METRICS: [Metric, string][] = [['open', 'Open'], ['escalated', 'Escalated'], ['unassigned', 'Unassigned'], ['total', 'All']];
const SCALE = ['#fde3cf', '#fbc08e', '#f59a4e', '#e56a1c', '#a8400a'];
const age = (hours: number) => (hours < 1 ? '<1h' : hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`);
const stamp = (value: string) => new Date(value).toLocaleString(undefined, {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'});

async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`/api/operations/${path}`, {
    method,
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) {
    window.location.assign(`/login?redirectTo=${encodeURIComponent(window.location.pathname)}`);
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok) throw new Error(result.error || 'Unable to complete the operation.');
  return result;
}

function ComplaintsWorldMap({countries, metric, selected, onSelect}: {countries: Country[]; metric: Metric; selected: string; onSelect: (code: string) => void}) {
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
      .then(response => {
        if (!response.ok) throw new Error('Boundary data unavailable');
        return response.json();
      })
      .then(setBoundaries)
      .catch(error => {
        if (error.name !== 'AbortError') setBoundaryError(true);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    let cancelled = false;
    void import('leaflet').then(L => {
      if (cancelled || !box.current || map.current) return;
      lib.current = L;
      const instance = L.map(box.current, {center: [22, 12], zoom: 2, minZoom: 2, maxZoom: 6, worldCopyJump: true, attributionControl: false, scrollWheelZoom: false});
      L.control.attribution({prefix: false}).addAttribution('Boundaries: <a href="https://www.naturalearthdata.com/">Natural Earth</a> · Aggregated by country').addTo(instance);
      layer.current = L.layerGroup().addTo(instance);
      map.current = instance;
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
    const max = Math.max(...countries.map(country => country[metric]), 1);
    const level = (value: number) => Math.min(SCALE.length - 1, Math.floor(Math.sqrt(value / max) * SCALE.length));
    if (boundaries) {
      L.geoJSON(boundaries, {
        style: feature => {
          const code = feature?.properties?.code;
          const value = countries.find(country => country.code === code)?.[metric] || 0;
          const chosen = Boolean(selected) && selected === code;
          return {color: chosen ? '#0866e8' : '#fff', weight: chosen ? 2.5 : 0.7, fillColor: value ? SCALE[level(value)] : '#e3eaf3', fillOpacity: 0.9};
        },
        onEachFeature: (feature, polygon) => {
          const code = feature.properties?.code as string | undefined;
          const value = countries.find(country => country.code === code)?.[metric] || 0;
          const tip = document.createElement('span');
          tip.textContent = `${feature.properties?.name}: ${value.toLocaleString()} ${metric === 'total' ? 'complaints' : metric}`;
          polygon.bindTooltip(tip);
          if (code && /^[A-Z]{2}$/.test(code) && value > 0) polygon.on('click', () => onSelect(code));
        },
      }).addTo(layer.current);
    }
    countries
      .filter(country => country[metric] > 0)
      .forEach(country => {
        const marker = L.circleMarker([country.lat, country.lng], {
          radius: 6 + Math.sqrt(country[metric] / max) * 18,
          color: selected === country.code ? '#0866e8' : '#fff',
          weight: selected === country.code ? 3 : 2,
          fillColor: SCALE[level(country[metric])],
          fillOpacity: 0.88,
        });
        marker.on('click', () => onSelect(country.code));
        const tip = document.createElement('span');
        tip.textContent = `${country.name}: ${country.open} open · ${country.escalated} escalated · ${country.unassigned} unassigned`;
        marker.bindTooltip(tip, {direction: 'top'});
        marker.addTo(layer.current!);
        L.marker([country.lat, country.lng], {
          interactive: false,
          icon: L.divIcon({className: s.bubbleLabel, html: String(country[metric]), iconSize: [30, 16], iconAnchor: [15, 8]}),
        }).addTo(layer.current!);
      });
  }, [ready, boundaries, countries, metric, selected, onSelect]);

  return (
    <div className={s.mapWrap}>
      <div ref={box} className={s.map} role="region" aria-label="Map of complaints by country" />
      <div className={s.legend} aria-hidden="true">
        <b>{metric === 'total' ? 'All complaints' : `${metric[0].toUpperCase()}${metric.slice(1)} complaints`}</b>
        <div>{SCALE.map(color => <i key={color} style={{background: color}} />)}<span>low → high</span></div>
      </div>
      {boundaryError ? <p className={s.mapNote}>Country boundaries are unavailable; showing markers only.</p> : null}
    </div>
  );
}

export default function ComplaintsMap({mode}: {mode: 'staff' | 'admin'}) {
  const [data, setData] = useState<Overview | null>(null);
  const [days, setDays] = useState(90);
  const [category, setCategory] = useState('');
  const [metric, setMetric] = useState<Metric>('open');
  const [selected, setSelected] = useState('');
  const [list, setList] = useState<CaseList | null>(null);
  const [listError, setListError] = useState('');
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [trace, setTrace] = useState<Trace | null>(null);
  const [escalating, setEscalating] = useState<Case | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState('');
  const [formError, setFormError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(''), 5000);
  }, []);

  const load = useCallback(async () => {
    try {
      setData(await api(`complaints-map?days=${days}${category ? `&category=${encodeURIComponent(category)}` : ''}`));
      setError('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load complaints.');
    }
  }, [days, category]);
  useEffect(() => {
    void load();
  }, [load]);

  const loadCases = useCallback(async () => {
    if (!selected) return;
    try {
      setList(await api(`complaints-map/cases?countryCode=${selected}&view=${metric === 'total' ? 'all' : metric}&days=${days}${category ? `&category=${encodeURIComponent(category)}` : ''}`));
      setListError('');
    } catch (reason) {
      setList(null);
      setListError(reason instanceof Error ? reason.message : 'Unable to load cases.');
    }
  }, [selected, metric, days, category]);
  useEffect(() => {
    void loadCases();
  }, [loadCases]);

  const countries = useMemo(() => data?.countries ?? [], [data]);
  const ranked = useMemo(() => {
    const rows = [...countries, ...(data?.noCountry ? [data.noCountry] : [])];
    return rows.sort((a, b) => b[metric] - a[metric]).filter(country => country[metric] > 0);
  }, [countries, data, metric]);
  const current = [...countries, ...(data?.noCountry ? [data.noCountry] : [])].find(country => country.code === selected) || null;

  async function act(item: Case, body: Record<string, unknown>, done: string) {
    setBusy(item.id);
    setFormError('');
    try {
      await api(`tickets/${item.id}`, 'PATCH', body);
      notify(done);
      setEscalating(null);
      setReason('');
      await Promise.all([load(), loadCases()]);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Unable to complete the action.';
      if (escalating) setFormError(message);
      else notify(message);
    } finally {
      setBusy('');
    }
  }
  async function showTrace(item: Case) {
    try {
      setTrace(await api(`tickets/${item.id}/route`));
    } catch (reason) {
      notify(reason instanceof Error ? reason.message : 'Unable to load the route.');
    }
  }

  const totals = data?.totals;
  return (
    <div className={s.page}>
      <header className={s.head}>
        <div>
          <h1>Complaints Map</h1>
          <p>
            Where customer complaints are coming from, and where each one is routed.{' '}
            {mode === 'admin' ? 'Reassign or escalate any case.' : 'Take a case, escalate it, and trace its route.'} Counts are grouped by country; customer names and emails are never shown.
          </p>
        </div>
        <div className={s.filters}>
          <select className={s.control} aria-label="Period" value={days} onChange={event => setDays(Number(event.target.value))}>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
            <option value={365}>Last 12 months</option>
          </select>
          <select className={s.control} aria-label="Category" value={category} onChange={event => setCategory(event.target.value)}>
            <option value="">All categories</option>
            {(data?.categories ?? []).map(name => <option key={name}>{name}</option>)}
          </select>
          <button type="button" className={s.control} onClick={() => void load().then(loadCases)}><RefreshCw size={13} /> Refresh</button>
        </div>
      </header>

      {error ? <p role="alert" className={s.alert}>{error}</p> : null}
      {toast ? <p role="status" className={s.toast}>{toast}</p> : null}

      <section className={s.kpis} aria-label="Complaint totals">
        {[
          ['Open complaints', totals?.open, 'Not yet resolved'],
          ['Escalated', totals?.escalated, 'Raised to a senior reviewer'],
          ['Unassigned', totals?.unassigned, 'No owner yet'],
          ['Countries affected', totals?.countries, totals?.unlocated ? `${totals.unlocated} open case${totals.unlocated === 1 ? '' : 's'} without a country` : 'With at least one case'],
        ].map(([label, value, note]) => (
          <div key={String(label)} className={s.kpi}>
            <span>{label}</span>
            <b>{value ?? '—'}</b>
            <small>{note}</small>
          </div>
        ))}
      </section>

      <section className={s.card} aria-label="Map">
        <div className={s.mapHead}>
          <h2>Complaints by country</h2>
          <div className={s.tabs} role="tablist" aria-label="Map metric">
            {METRICS.map(([key, label]) => (
              <button key={key} type="button" role="tab" aria-selected={metric === key} onClick={() => setMetric(key)}>{label}</button>
            ))}
          </div>
        </div>
        <ComplaintsWorldMap countries={countries} metric={metric} selected={selected} onSelect={setSelected} />
      </section>

      <div className={s.row}>
        <section className={s.card} aria-label="Countries ranked by complaints">
          <h2>Where complaints come from</h2>
          {!data ? <p className={s.note}>Loading…</p> : ranked.length === 0 ? <p className={s.note}>No complaints match these filters.</p> : (
            <div className={s.tableWrap}>
              <table className={s.table}>
                <thead><tr><th>Country</th><th>Open</th><th>Escalated</th><th>Unassigned</th><th>Avg age</th><th>Top issues</th></tr></thead>
                <tbody>
                  {ranked.map(country => (
                    <tr key={country.code} className={selected === country.code ? s.on : undefined}>
                      <td><button type="button" className={s.link} onClick={() => setSelected(country.code)}>{country.name}</button><small>{country.regionName}</small></td>
                      <td>{country.open}</td>
                      <td>{country.escalated || '—'}</td>
                      <td>{country.unassigned || '—'}</td>
                      <td>{country.open ? age(country.avgAgeHours) : '—'}</td>
                      <td>{country.topCategories.map(item => `${item.name} (${item.count})`).join(', ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className={s.card} aria-label="Cases and routing">
          <h2>{current ? `${current.name} — cases` : 'Cases & routing'}</h2>
          {!selected ? <p className={s.note}>Select a country on the map or in the table to see its cases, who owns them, and to route them.</p> : listError ? <p role="alert" className={s.alert}>{listError}</p> : !list ? <p className={s.note}>Loading…</p> : list.cases.length === 0 ? <p className={s.note}>No cases for this view.</p> : (
            <ul className={s.cases}>
              {list.cases.map(item => (
                <li key={item.id}>
                  <div className={s.caseTop}>
                    <b>{item.reference}</b>
                    <span className={`${s.pill} ${item.escalated ? s.pRed : item.priority === 'High' ? s.pAmber : s.pGray}`}>{item.escalated ? 'Escalated' : item.status}</span>
                    <small>{item.category} · {age(item.ageHours)} old · {item.customer}</small>
                  </div>
                  <p>{item.subject}</p>
                  <div className={s.caseOwner}>
                    <span>{item.assigneeName ? `Owner: ${item.assigneeName}` : 'No owner'}</span>
                    <div className={s.actions}>
                      <button type="button" onClick={() => void showTrace(item)}><GitBranch size={13} /> Trace route</button>
                      {!item.resolved && item.assigneeId !== list.me ? (
                        <button type="button" disabled={busy === item.id} onClick={() => void act(item, {action: 'assign', assigneeId: list.me}, `${item.reference} assigned to you.`)}><UserCheck size={13} /> Assign to me</button>
                      ) : null}
                      {!item.resolved && list.admin ? (
                        <select
                          aria-label={`Reassign ${item.reference}`}
                          value=""
                          disabled={busy === item.id}
                          onChange={event => event.target.value && void act(item, {action: 'assign', assigneeId: event.target.value === '__none' ? null : event.target.value}, `${item.reference} reassigned.`)}>
                          <option value="">Reassign…</option>
                          {item.assigneeId ? <option value="__none">Unassign</option> : null}
                          {list.agents.filter(agent => agent.id !== item.assigneeId).map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
                        </select>
                      ) : null}
                      {!item.resolved && !item.escalated ? (
                        <button type="button" onClick={() => { setEscalating(item); setReason(''); setFormError(''); }}><Flag size={13} /> Escalate</button>
                      ) : null}
                    </div>
                  </div>
                </li>
              ))}
              {list.total > list.cases.length ? <li className={s.note}>Showing {list.cases.length} of {list.total}. Narrow the filters to see the rest.</li> : null}
            </ul>
          )}
          {selected ? <a className={s.more} href={mode === 'admin' ? '/admin/support' : '/staff/queue'}>Open the full case queue <ArrowRight size={13} /></a> : null}
        </section>
      </div>

      {trace ? (
        <div className={s.scrim} role="presentation" onClick={() => setTrace(null)}>
          <section
            className={s.dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="route-title"
            onKeyDown={event => {
              if (event.key === 'Escape') setTrace(null);
              containDialogFocus(event);
            }}
            onClick={event => event.stopPropagation()}>
            <button type="button" className={s.close} aria-label="Close" onClick={() => setTrace(null)}><X size={16} /></button>
            <h2 id="route-title">Route · {trace.reference}</h2>
            <p className={s.note}>{trace.subject} — currently {trace.currentOwner ? `with ${trace.currentOwner}` : 'unassigned'}{trace.escalated ? ' (escalated)' : ''}.</p>
            <ol className={s.steps}>
              {trace.steps.map((step, index) => (
                <li key={index}>
                  <i aria-hidden="true" />
                  <div>
                    <b>{step.action}</b>
                    <span>{step.by} · {stamp(step.at)}</span>
                    {step.note ? <small>{step.note}</small> : null}
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </div>
      ) : null}

      {escalating ? (
        <div className={s.scrim} role="presentation" onClick={() => setEscalating(null)}>
          <form
            className={s.dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="escalate-title"
            onKeyDown={event => {
              if (event.key === 'Escape') setEscalating(null);
              containDialogFocus(event);
            }}
            onClick={event => event.stopPropagation()}
            onSubmit={event => {
              event.preventDefault();
              if (reason.trim().length < 3) return setFormError('Describe why this case needs escalation.');
              void act(escalating, {action: 'escalate', reason: reason.trim()}, `${escalating.reference} escalated.`);
            }}>
            <button type="button" className={s.close} aria-label="Close" onClick={() => setEscalating(null)}><X size={16} /></button>
            <h2 id="escalate-title"><TriangleAlert size={16} /> Escalate {escalating.reference}</h2>
            <p className={s.note}>Escalating raises the priority and puts this case at the top of the senior review list. The reason is recorded in the audit trail.</p>
            <label>
              Reason
              <textarea value={reason} maxLength={200} rows={3} onChange={event => setReason(event.target.value)} autoFocus />
            </label>
            {formError ? <p role="alert" className={s.alert}>{formError}</p> : null}
            <div className={s.dialogActions}>
              <button type="button" onClick={() => setEscalating(null)}>Cancel</button>
              <button type="submit" className={s.primary} disabled={busy === escalating.id}>Escalate case</button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
