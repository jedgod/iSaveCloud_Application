'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {CheckCheck, Clock, Download, FolderOpen, ShieldCheck, Star} from 'lucide-react';
import StaffShell from '@/components/staff/staff-shell';
import u from '../../admin/users/users.module.css';
import s from './reports.module.css';

type Stats = {created: number; resolved: number; avgHours: number | null; slaMet: number | null};
type Report = {
  from: string;
  to: string;
  days: number;
  current: Stats;
  previous: Stats;
  series: {day: string; created: number; resolved: number; avgHours: number | null}[];
  categories: {name: string; cases: number; percent: number; avgHours: number | null; slaMet: number | null}[];
  team: {name: string; resolved: number; avgHours: number; slaMet: number}[];
  priorities: {name: string; cases: number}[];
  totalCreated: number;
  teams: string[];
};
const COLORS = ['#e5483b', '#f3a500', '#12ad9c'];
const BARS = ['#5aa8f2', '#12ad9c', '#9ec7f5', '#8b6fe0', '#f3b72f', '#9aa7bc'];
const iso = (d: Date) => d.toISOString().slice(0, 10);
const dur = (hours: number | null) => (hours == null ? '—' : hours < 1 ? `${Math.max(1, Math.round(hours * 60))}m` : `${Math.floor(hours)}h ${String(Math.round((hours % 1) * 60)).padStart(2, '0')}m`);
const pct = (value: number | null) => (value == null ? '—' : `${Math.round(value)}%`);

async function api(path: string) {
  const response = await fetch(`/api/operations/${path}`, {cache: 'no-store'});
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fstaff%2Freports');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok) throw new Error(result.error || 'Unable to load the report.');
  return result;
}
function Delta({now, before, unit, lowerIsBetter}: {now: number | null; before: number | null; unit: string; lowerIsBetter?: boolean}) {
  if (now == null || before == null) return <small>No earlier period to compare</small>;
  const diff = now - before;
  const good = lowerIsBetter ? diff <= 0 : diff >= 0;
  return (
    <small>
      <span className={good ? s.good : s.bad}>{diff >= 0 ? '↑' : '↓'} {Math.abs(Math.round(diff * 10) / 10)}{unit}</span> vs. previous period
    </small>
  );
}

function Combo({series}: {series: Report['series']}) {
  const maxC = Math.max(...series.map(p => Math.max(p.created, p.resolved)), 1);
  const maxH = Math.max(...series.map(p => p.avgHours ?? 0), 1);
  const x = (i: number) => 46 + ((i + 0.5) / series.length) * 520;
  const bw = Math.max(2, (520 / series.length) * 0.6);
  const yc = (v: number) => 170 - (v / maxC) * 150;
  const yh = (v: number) => 170 - (v / maxH) * 150;
  const line = (key: 'resolved') => series.map((p, i) => `${x(i)},${yc(p[key])}`).join(' ');
  const hrs = series.flatMap((p, i) => (p.avgHours == null ? [] : [`${x(i)},${yh(p.avgHours)}`])).join(' ');
  const step = Math.max(1, Math.ceil(series.length / 9));
  return (
    <svg className={s.chart} viewBox="0 0 640 210" role="img" aria-label="Cases created, cases resolved and average resolution time per day">
      {[0, 1, 2, 3].map(i => (
        <g key={i}>
          <line x1="46" x2="566" y1={170 - i * 50} y2={170 - i * 50} stroke="#e3eaf2" />
          <text x="40" y={174 - i * 50} textAnchor="end" fontSize="10" fill="#71819b">{Math.round((maxC / 3) * i)}</text>
          <text x="572" y={174 - i * 50} fontSize="10" fill="#71819b">{Math.round(((maxH / 3) * i) * 10) / 10}</text>
        </g>
      ))}
      {series.map((p, i) => <rect key={p.day} x={x(i) - bw / 2} y={yc(p.created)} width={bw} height={170 - yc(p.created)} fill="#9ec7f5" />)}
      <polyline points={line('resolved')} fill="none" stroke="#102039" strokeWidth="2" />
      {hrs ? <polyline points={hrs} fill="none" stroke="#12ad9c" strokeWidth="2" /> : null}
      {series.map((p, i) => (i % step === 0 ? <text key={p.day} x={x(i)} y="190" textAnchor="middle" fontSize="10" fill="#71819b">{new Date(`${p.day}T00:00:00`).toLocaleDateString(undefined, {month: 'short', day: 'numeric'})}</text> : null))}
    </svg>
  );
}
function Donut({items, total}: {items: {name: string; cases: number}[]; total: number}) {
  let acc = 0;
  const r = 52;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 150 150" width="170" height="170" role="img" aria-label="Cases by priority">
      <circle cx="75" cy="75" r={r} fill="none" stroke="#eef2f8" strokeWidth="22" />
      {total
        ? items.map((item, i) => {
            const len = (item.cases / total) * c;
            const el = <circle key={item.name} cx="75" cy="75" r={r} fill="none" stroke={COLORS[i]} strokeWidth="22" strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-acc} transform="rotate(-90 75 75)" />;
            acc += len;
            return el;
          })
        : null}
      <text x="75" y="75" textAnchor="middle" fontSize="20" fontWeight="700" fill="#132341">{total}</text>
      <text x="75" y="92" textAnchor="middle" fontSize="10" fill="#71819b">Total Cases</text>
    </svg>
  );
}

export default function ReportsPage() {
  const today = new Date();
  const [me, setMe] = useState<{name: string; role: string} | null>(null);
  const [from, setFrom] = useState(iso(new Date(today.getTime() - 29 * 86400000)));
  const [to, setTo] = useState(iso(today));
  const [team, setTeam] = useState('');
  const [priority, setPriority] = useState('');
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(''), 5000);
  }, []);
  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams({from, to});
      if (team) params.set('team', team);
      if (priority) params.set('priority', priority);
      setData(await api(`reports?${params}`));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load the report.');
    }
  }, [from, to, team, priority]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    api('summary')
      .then(summary => setMe({name: summary.user?.name || 'Support Team', role: String(summary.user?.role || '').toUpperCase() === 'STAFF' ? 'Staff' : 'Administrator'}))
      .catch(() => setMe({name: 'Support Team', role: 'Staff'}));
  }, []);

  function exportCsv() {
    if (!data) return;
    const q = (v: string | number | null) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [
      ['Issue category', 'Cases', '% of total', 'Avg resolution (hours)', 'SLA met %'].map(q).join(','),
      ...data.categories.map(c => [c.name, c.cases, c.percent.toFixed(1), c.avgHours?.toFixed(2) ?? '', c.slaMet?.toFixed(0) ?? ''].map(q).join(',')),
      '',
      ['Team member', 'Cases resolved', 'Avg resolution (hours)', 'SLA met %'].map(q).join(','),
      ...data.team.map(t => [t.name, t.resolved, t.avgHours.toFixed(2), t.slaMet.toFixed(0)].map(q).join(',')),
    ];
    const url = URL.createObjectURL(new Blob([lines.join('\n')], {type: 'text/csv'}));
    const a = document.createElement('a');
    a.href = url;
    a.download = `support-report-${data.from}-to-${data.to}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    notify('Report exported. It contains totals only, with no customer details.');
  }

  const c = data?.current;
  const p = data?.previous;
  return (
    <StaffShell active="reports" name={me?.name || 'Support Team'} role={me?.role || 'Staff'} onBell={() => notify('No new notifications.')}>
      <div className={u.page}>
        <div className={s.head}>
          <div className={u.heading} style={{marginBottom: 0}}><div><h1>Reports</h1><p>Measure customer support volume, service quality, and resolution</p></div></div>
          <div className={s.filters}>
            <input className={s.control} type="date" aria-label="From date" value={from} max={to} onChange={event => event.target.value && setFrom(event.target.value)} />
            <input className={s.control} type="date" aria-label="To date" value={to} min={from} max={iso(today)} onChange={event => event.target.value && setTo(event.target.value)} />
            <select className={s.control} aria-label="Team" value={team} onChange={event => setTeam(event.target.value)}>
              <option value="">All Teams</option>
              {(data?.teams ?? []).map(name => <option key={name}>{name}</option>)}
            </select>
            <select className={s.control} aria-label="Priority" value={priority} onChange={event => setPriority(event.target.value)}>
              <option value="">All Priorities</option><option>High</option><option>Medium</option><option>Low</option>
            </select>
            <button className={`${u.btn} ${u.primary}`} style={{height: 40}} disabled={!data} onClick={exportCsv}><Download size={16} /> Export Report</button>
          </div>
        </div>
        {error ? <div className={u.error} role="alert">{error} <button className={u.link} onClick={() => void load()}>Retry</button></div> : null}

        <div className={s.kpis}>
          <div className={`${u.card} ${s.kpi}`}><span className={s.kpiIcon} style={{background: '#e3efff', color: '#0a56c2'}}><FolderOpen size={26} /></span><div><span>Cases Resolved</span><b>{c ? c.resolved.toLocaleString() : '—'}</b><Delta now={c?.resolved ?? null} before={p?.resolved ?? null} unit="" /></div></div>
          <div className={`${u.card} ${s.kpi}`}><span className={s.kpiIcon} style={{background: '#dcf5ea', color: '#0a8a62'}}><Clock size={26} /></span><div><span>Average Resolution</span><b>{dur(c?.avgHours ?? null)}</b><Delta now={c?.avgHours ?? null} before={p?.avgHours ?? null} unit="h" lowerIsBetter /></div></div>
          <div className={`${u.card} ${s.kpi}`}><span className={s.kpiIcon} style={{background: '#ece8fb', color: '#5b45c4'}}><ShieldCheck size={26} /></span><div><span>SLA Met</span><b>{pct(c?.slaMet ?? null)}</b><Delta now={c?.slaMet ?? null} before={p?.slaMet ?? null} unit="%" /></div></div>
          <div className={`${u.card} ${s.kpi}`}><span className={s.kpiIcon} style={{background: '#fff1dc', color: '#d98a00'}}><Star size={26} /></span><div><span>Customer Satisfaction</span><b>—</b><small>Not collected yet</small></div></div>
        </div>

        <div className={s.row}>
          <section className={`${u.card} ${s.panel}`} aria-label="Case volume">
            <h2>Case Volume and Resolution Over Time</h2>
            <div className={s.legend}><span><i style={{background: '#9ec7f5'}} />Cases created</span><span><i style={{background: '#102039'}} />Cases resolved</span><span><i style={{background: '#12ad9c'}} />Average resolution (hrs, right axis)</span></div>
            {data ? <Combo series={data.series} /> : <div className={u.empty}>Loading…</div>}
          </section>
          <section className={`${u.card} ${s.panel}`} aria-label="Cases by priority">
            <h2>Cases by Priority</h2>
            <div className={s.donutWrap}>
              {data ? <Donut items={data.priorities} total={data.totalCreated} /> : null}
              <div className={s.legendList}>{(data?.priorities ?? []).map((item, i) => <div key={item.name}><i className={s.dot} style={{background: COLORS[i]}} />{item.name}<span>{item.cases} · {data && data.totalCreated ? Math.round((item.cases / data.totalCreated) * 100) : 0}%</span></div>)}</div>
            </div>
            <p className={s.note}>Cases carry no channel field yet, so the breakdown is by priority.</p>
          </section>
        </div>

        <section className={`${u.card} ${s.panel}`} style={{marginBottom: 12}} aria-label="Cases by issue category">
          <h2>Cases by Issue Category</h2>
          <div className={s.bars}>
            {(data?.categories ?? []).slice(0, 6).map((item, i) => (
              <div key={item.name} className={s.bar}><span>{item.name}</span><span><i style={{width: `${(item.cases / Math.max(data?.categories[0]?.cases ?? 1, 1)) * 100}%`, background: BARS[i]}} /></span><b>{item.cases}</b><span className={s.note} style={{margin: 0}}>{Math.round(item.percent)}%</span></div>
            ))}
            {data && !data.categories.length ? <div className={u.empty}>No cases in this period.</div> : null}
          </div>
        </section>

        <div className={s.row2}>
          <section className={`${u.card} ${s.panel}`} aria-label="Top issue categories">
            <h2>Top Issue Categories</h2>
            <div className={s.tableWrap}><table className={s.table}><thead><tr><th>#</th><th>Issue Category</th><th>Cases</th><th>% of Total</th><th>Avg. Resolution</th><th>SLA Met</th></tr></thead>
              <tbody>{(data?.categories ?? []).slice(0, 8).map((item, i) => <tr key={item.name}><td>{i + 1}</td><td>{item.name}</td><td>{item.cases}</td><td>{Math.round(item.percent)}%</td><td>{dur(item.avgHours)}</td><td>{pct(item.slaMet)}</td></tr>)}</tbody></table>
              {data && !data.categories.length ? <div className={u.empty}>No cases in this period.</div> : null}</div>
          </section>
          <section className={`${u.card} ${s.panel}`} aria-label="Team performance">
            <h2>Team Performance</h2>
            <div className={s.tableWrap}><table className={s.table}><thead><tr><th>Team Member</th><th>Cases Resolved</th><th>Avg. Resolution</th><th>SLA Met</th><th>CSAT</th></tr></thead>
              <tbody>{(data?.team ?? []).slice(0, 8).map(item => <tr key={item.name}><td>{item.name}</td><td>{item.resolved}</td><td>{dur(item.avgHours)}</td><td>{pct(item.slaMet)}</td><td>—</td></tr>)}</tbody></table>
              {data && !data.team.length ? <div className={u.empty}>No resolved cases in this period.</div> : null}</div>
          </section>
        </div>
        <p className={s.note}><CheckCheck size={13} style={{verticalAlign: '-2px'}} /> Figures are totals for the selected period. SLA targets: High 4h, Medium 12h, Low 24h. No individual customer data appears on this page.</p>
      </div>
      {toast ? <div className={u.toast} role="status">{toast}</div> : null}
    </StaffShell>
  );
}
