'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {ArrowRight, Check, Clock, Cloud, CreditCard, Cpu, FileText, RefreshCw, Share2, TriangleAlert, Users, Ellipsis, Plus, Settings} from 'lucide-react';
import StaffShell from '@/components/staff/staff-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import u from '../../admin/users/users.module.css';
import s from './incidents.module.css';

type Incident = {
  id: string;
  code: string;
  title: string;
  severity: 'Critical' | 'Major' | 'Minor';
  service: string;
  region: string | null;
  status: string;
  customerUpdate: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';
  escalationChannel: string | null;
  ownerId: string | null;
  owner: string | null;
  affectedCustomers: number;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
};
type Overview = {
  now: string;
  banner: 'operational' | 'degraded' | 'outage';
  ongoing: number;
  databaseMs: number;
  kpis: {active: number; critical: number; major: number; minor: number; customersImpacted: number; regions: number; degraded: number; updatesPending: number};
  services: {name: string; status: string; uptime: number; incidents: number}[];
  timeline: {at: string; incidents: number; customers: number}[];
  regions: {name: string; customers: number}[];
  incidents: Incident[];
  owners: {id: string; name: string}[];
  options: {services: string[]; regions: string[]; severities: string[]; statuses: string[]};
  me: string;
};
type Detail = Incident & {updates: {id: string; authorName: string; body: string; customerFacing: boolean; statusTo: string | null; createdAt: string}[]};
type Dialog = {kind: 'declare'} | {kind: 'update'; id: string} | {kind: 'resolve'; id: string} | {kind: 'customer'; id: string} | {kind: 'uptime'} | null;

const SERVICE_ICON: Record<string, typeof Cpu> = {API: Cpu, Uploads: Cloud, Sync: RefreshCw, Sharing: Share2, Billing: CreditCard};
const STATUS_LABEL: Record<string, string> = {INVESTIGATING: 'Investigating', IDENTIFIED: 'Identified', MONITORING: 'Monitoring', RESOLVED: 'Resolved'};
const CU_LABEL: Record<string, string> = {NOT_STARTED: 'Not started', IN_PROGRESS: 'In Progress', COMPLETED: 'Completed'};
const stamp = (value: string) => new Date(value).toLocaleString(undefined, {month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC'}) + ' UTC';

async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`/api/operations/${path}`, {
    method,
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fstaff%2Fincidents');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok) throw new Error(result.error || 'Unable to complete the operation.');
  return result;
}

function Timeline({points, hours}: {points: Overview['timeline']; hours: number}) {
  const maxCustomers = Math.max(...points.map(point => point.customers), 1);
  const maxIncidents = Math.max(...points.map(point => point.incidents), 1);
  const x = (index: number) => 52 + (index / Math.max(points.length - 1, 1)) * 296;
  const yc = (value: number) => 130 - (value / maxCustomers) * 110;
  const yi = (value: number) => 130 - (value / maxIncidents) * 110;
  const customers = points.map((point, index) => `${x(index)},${yc(point.customers)}`).join(' ');
  const incidents = points.map((point, index) => `${x(index)},${yi(point.incidents)}`).join(' ');
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(fraction => Math.round(fraction * (points.length - 1)));
  return (
    <svg className={s.chart} viewBox="0 0 400 175" role="img" aria-label={`Active incidents and affected customers over the last ${hours} hours`}>
      {[0, 1, 2, 3].map(step => (
        <g key={step}>
          <line x1="52" x2="348" y1={130 - step * 36.6} y2={130 - step * 36.6} stroke="#e3eaf2" />
          <text x="46" y={134 - step * 36.6} textAnchor="end" fontSize="9.5" fill="#71819b">
            {Math.round((maxCustomers / 3) * step)}
          </text>
          <text x="354" y={134 - step * 36.6} fontSize="9.5" fill="#71819b">
            {Math.round(((maxIncidents / 3) * step) * 10) / 10}
          </text>
        </g>
      ))}
      <polygon points={`52,130 ${customers} 348,130`} fill="#2196f3" opacity="0.15" />
      <polyline points={customers} fill="none" stroke="#0866e8" strokeWidth="2" />
      <polyline points={incidents} fill="none" stroke="#e03c43" strokeWidth="2" />
      {ticks.map(index => (
        <text key={index} x={x(index)} y="150" textAnchor="middle" fontSize="9.5" fill="#71819b">
          {new Date(points[index]?.at ?? Date.now()).toLocaleString(undefined, hours > 24 ? {month: 'short', day: 'numeric'} : {hour: '2-digit', minute: '2-digit', hour12: false})}
        </text>
      ))}
      <text x="12" y="75" fontSize="9.5" fill="#71819b" transform="rotate(-90 12 75)" textAnchor="middle">
        Customers
      </text>
      <text x="394" y="75" fontSize="9.5" fill="#71819b" transform="rotate(90 394 75)" textAnchor="middle">
        Active incidents
      </text>
    </svg>
  );
}

export default function IncidentMonitorPage() {
  const [me, setMe] = useState<{name: string; role: string} | null>(null);
  const [data, setData] = useState<Overview | null>(null);
  const [range, setRange] = useState('24h');
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 6000);
  }, []);
  const load = useCallback(
    async (manual = false) => {
      if (manual) setRefreshing(true);
      try {
        setData(await api(`incident-overview?range=${range}`));
        setError('');
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Unable to load incidents.');
      } finally {
        setRefreshing(false);
      }
    },
    [range],
  );
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 60000);
    return () => clearInterval(timer);
  }, [load]);
  useEffect(() => {
    api('summary')
      .then(summary => setMe({name: summary.user?.name || 'Support Team', role: String(summary.user?.role || '').toUpperCase() === 'STAFF' ? 'Staff' : 'Administrator'}))
      .catch(() => setMe({name: 'Support Team', role: 'Staff'}));
    const close = () => setMenu(null);
    const key = (event: KeyboardEvent) => event.key === 'Escape' && (setDialog(null), setMenu(null));
    document.addEventListener('click', close);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', key);
    };
  }, []);
  useEffect(() => {
    if (dialog && 'id' in dialog) {
      api(`incidents/${encodeURIComponent(dialog.id)}`)
        .then(setDetail)
        .catch(() => setDetail(null));
    } else setDetail(null);
  }, [dialog]);

  async function submit(path: string, method: string, body: unknown, message: string) {
    setBusy(true);
    setFormError('');
    try {
      await api(path, method, body);
      setDialog(null);
      notify(message);
      await load();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to save.');
    } finally {
      setBusy(false);
    }
  }
  const read = (form: HTMLFormElement) => Object.fromEntries(new FormData(form).entries()) as Record<string, string>;

  const k = data?.kpis;
  const rows = (data?.incidents ?? []).slice(0, showAll ? 50 : 6);
  const target = dialog && 'id' in dialog ? data?.incidents.find(item => item.id === dialog.id) : null;
  const bannerClass = data?.banner === 'outage' ? s.badBanner : data?.banner === 'degraded' ? s.warnBanner : s.okBanner;
  const maxRegion = Math.max(...(data?.regions ?? []).map(region => region.customers), 1);

  return (
    <StaffShell active="incidents" name={me?.name || 'Support Team'} role={me?.role || 'Staff'} alerts={k?.updatesPending ?? 0} onBell={() => notify(k?.updatesPending ? `${k.updatesPending} incident${k.updatesPending === 1 ? ' needs' : 's need'} a customer update.` : 'No updates pending.')}>
      <div className={u.page}>
        <div className={s.head}>
          <div className={u.heading} style={{marginBottom: 0}}>
            <div>
              <h1>Incident Monitor</h1>
              <p>Track service health and customer impact during incidents</p>
            </div>
          </div>
          <div style={{display: 'flex', gap: 10, flexWrap: 'wrap'}}>
            <div className={s.updated}>
              <Clock size={20} color="#2a5db8" />
              <span>
                Last updated
                <b>{data ? stamp(data.now) : '—'}</b>
              </span>
            </div>
            <button className={u.btn} style={{height: 46}} disabled={refreshing} onClick={() => void load(true)}>
              <RefreshCw size={16} /> {refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
            <button
              className={`${u.btn} ${u.primary}`}
              style={{height: 46}}
              onClick={() => {
                setFormError('');
                setDialog({kind: 'declare'});
              }}>
              <Plus size={16} /> Declare Incident
            </button>
          </div>
        </div>

        {error ? (
          <div className={u.error} role="alert">
            {error}{' '}
            <button className={u.link} onClick={() => void load()}>
              Retry
            </button>
          </div>
        ) : null}

        <div className={`${s.banner} ${bannerClass}`} role="status">
          <span className={s.bannerIcon}>{data?.banner === 'operational' ? <Check size={30} /> : <TriangleAlert size={28} />}</span>
          <div>
            <h2>{data?.banner === 'outage' ? 'Service Disruption' : data?.banner === 'degraded' ? 'Some Services Are Degraded' : 'All Core Services Operational'}</h2>
            <p>
              {!data
                ? 'Checking service status…'
                : data.ongoing
                ? `We are monitoring ${data.ongoing} ongoing incident${data.ongoing === 1 ? '' : 's'}.`
                : 'No incidents are being tracked. Status reflects declared incidents and a live API and database check.'}
            </p>
          </div>
        </div>

        <div className={s.kpis}>
          <div className={`${u.card} ${s.kpi}`}>
            <span className={s.kpiIcon} style={{background: '#fde4e5', color: '#c63a3f'}}>
              <TriangleAlert size={26} />
            </span>
            <div>
              <span>Active Incidents</span>
              <b>{k?.active ?? '—'}</b>
              <small>
                {k?.critical ?? 0} critical · {k?.major ?? 0} major · {k?.minor ?? 0} minor
              </small>
            </div>
          </div>
          <div className={`${u.card} ${s.kpi}`}>
            <span className={s.kpiIcon} style={{background: '#e3efff', color: '#0a56c2'}}>
              <Users size={26} />
            </span>
            <div>
              <span>Customers Impacted</span>
              <b>{k?.customersImpacted ?? '—'}</b>
              <small>
                Across {k?.regions ?? 0} region{k?.regions === 1 ? '' : 's'} (entered by staff)
              </small>
            </div>
          </div>
          <div className={`${u.card} ${s.kpi}`}>
            <span className={s.kpiIcon} style={{background: '#fff1dc', color: '#d98a00'}}>
              <Settings size={26} />
            </span>
            <div>
              <span>Services Degraded</span>
              <b>{k?.degraded ?? '—'}</b>
              <small>{k?.degraded ? 'See Service Health' : 'All core services operational'}</small>
            </div>
          </div>
          <div className={`${u.card} ${s.kpi}`}>
            <span className={s.kpiIcon} style={{background: '#ece8fb', color: '#5b45c4'}}>
              <FileText size={26} />
            </span>
            <div>
              <span>Updates Pending</span>
              <b>{k?.updatesPending ?? '—'}</b>
              <small>Incidents awaiting a customer update</small>
            </div>
          </div>
        </div>

        <div className={s.row}>
          <section className={`${u.card} ${s.panel}`} aria-label="Service health">
            <div className={s.panelHead}>
              <h3>Service Health</h3>
              <button className={s.link} onClick={() => setDialog({kind: 'uptime'})}>
                View Details <ArrowRight size={14} />
              </button>
            </div>
            <table className={s.table}>
              <thead>
                <tr>
                  <th>Service</th>
                  <th>Status</th>
                  <th>Uptime (30d)</th>
                </tr>
              </thead>
              <tbody>
                {(data?.services ?? []).map(service => {
                  const Icon = SERVICE_ICON[service.name] ?? Cpu;
                  const tone = service.status === 'Operational' ? s.ok : service.status === 'Degraded' ? s.warn : s.bad;
                  return (
                    <tr key={service.name}>
                      <td>
                        <span style={{display: 'inline-flex', gap: 10, alignItems: 'center'}}>
                          <Icon size={18} color="#2a5db8" /> {service.name}
                        </span>
                      </td>
                      <td className={tone}>
                        <i className={s.dot} style={{background: 'currentColor'}} />
                        {service.status}
                      </td>
                      <td>{service.uptime.toFixed(2)}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p className={s.note}>API also reflects a live database check ({data?.databaseMs ?? '—'} ms). Other services reflect declared incidents.</p>
          </section>

          <section className={`${u.card} ${s.panel}`} aria-label="Incident timeline">
            <div className={s.panelHead}>
              <h3>Incident Timeline</h3>
              <select className={s.control} aria-label="Timeline range" value={range} onChange={event => setRange(event.target.value)}>
                <option value="24h">Last 24 hours</option>
                <option value="7d">Last 7 days</option>
              </select>
            </div>
            <div className={s.legend}>
              <span>
                <i style={{background: '#e03c43'}} />
                Incidents
              </span>
              <span>
                <i style={{background: '#0866e8'}} />
                Affected customers
              </span>
            </div>
            {data ? <Timeline points={data.timeline} hours={range === '7d' ? 168 : 24} /> : null}
          </section>

          <section className={`${u.card} ${s.panel}`} aria-label="Regional impact">
            <div className={s.panelHead}>
              <h3>Regional Impact</h3>
            </div>
            <div className={s.regions}>
              {(data?.regions ?? []).map(region => (
                <div key={region.name} className={s.region}>
                  <div>
                    <b>{region.name}</b>
                    <span>{region.customers.toLocaleString()} customers</span>
                  </div>
                  <div className={s.regionBar}>
                    <i style={{width: `${(region.customers / maxRegion) * 100}%`}} />
                  </div>
                </div>
              ))}
              {data && !data.regions.length ? <div className={u.empty}>No regions are affected.</div> : null}
            </div>
            <p className={s.note}>Customer counts are entered by the person declaring the incident.</p>
          </section>
        </div>

        <section className={`${u.card} ${s.panel}`} aria-label="Active and recent incidents">
          <div className={s.panelHead}>
            <h3>Active and Recent Incidents</h3>
            <button className={s.link} onClick={() => setShowAll(!showAll)}>
              {showAll ? 'Show fewer' : 'View All Incidents'} <ArrowRight size={14} />
            </button>
          </div>
          <div className={s.tableWrap}>
            <table className={`${s.table} ${s.wide}`}>
              <thead>
                <tr>
                  <th>Incident ID</th>
                  <th>Severity</th>
                  <th>Service</th>
                  <th>Region</th>
                  <th>Status</th>
                  <th>Customer Update</th>
                  <th>Escalation Channel</th>
                  <th>Owner</th>
                  <th>Last Update</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map(item => (
                  <tr key={item.id}>
                    <td title={item.title}>{item.code}</td>
                    <td>
                      <span className={`${s.pill} ${s['s' + item.severity]}`}>{item.severity}</span>
                    </td>
                    <td>{item.service}</td>
                    <td>{item.region ?? <span className={s.muted}>—</span>}</td>
                    <td>
                      <span className={`${s.pill} ${s['st' + STATUS_LABEL[item.status]]}`}>{STATUS_LABEL[item.status]}</span>
                    </td>
                    <td>
                      <span className={`${s.pill} ${s['cu' + item.customerUpdate]}`}>{CU_LABEL[item.customerUpdate]}</span>
                    </td>
                    <td>{item.escalationChannel ?? <span className={s.muted}>—</span>}</td>
                    <td>{item.owner ?? '—'}</td>
                    <td>{stamp(item.updatedAt)}</td>
                    <td>
                      <div className={s.menuWrap} onClick={event => event.stopPropagation()}>
                        <button className={s.iconBtn} aria-label={`Actions for ${item.code}`} aria-expanded={menu === item.id} onClick={() => setMenu(menu === item.id ? null : item.id)}>
                          <Ellipsis size={18} />
                        </button>
                        {menu === item.id ? (
                          <div className={s.menuList} role="menu">
                            <button role="menuitem" onClick={() => { setMenu(null); setFormError(''); setDialog({kind: 'update', id: item.id}); }}>
                              View details &amp; post update
                            </button>
                            {item.status !== 'RESOLVED' ? (
                              <>
                                <button role="menuitem" onClick={() => { setMenu(null); setFormError(''); setDialog({kind: 'customer', id: item.id}); }}>
                                  Mark customer update completed
                                </button>
                                <button role="menuitem" onClick={() => { setMenu(null); setFormError(''); setDialog({kind: 'resolve', id: item.id}); }}>
                                  Resolve incident
                                </button>
                              </>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {data && !rows.length ? <div className={u.empty}>No incidents in the last 30 days.</div> : null}
          </div>
          <p className={s.note}>The escalation channel is recorded for reference. Messages are not sent to chat tools from this page.</p>
        </section>
      </div>

      {toast ? (
        <div className={u.toast} role="status">
          {toast}
        </div>
      ) : null}

      {dialog ? (
        <div className={u.scrim} onClick={() => !busy && setDialog(null)}>
          <div className={u.dialog} style={{width: 'min(580px, 100%)'}} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={containDialogFocus} onClick={event => event.stopPropagation()}>
            {dialog.kind === 'declare' && data ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  const f = read(event.currentTarget);
                  void submit('incidents', 'POST', {title: f.title?.trim(), severity: f.severity, service: f.service, region: f.region || null, affectedCustomers: f.affected || 0, escalationChannel: f.channel?.trim() || null, ownerId: f.owner, note: f.note?.trim() || undefined}, 'Incident declared and recorded in the audit trail.');
                }}>
                <h2 id="dialog-title">Declare incident</h2>
                <p>The affected service is shown as degraded until the incident is resolved.</p>
                <label>
                  Title
                  <input className={u.field} name="title" maxLength={120} autoFocus />
                </label>
                <div className={s.threeCols}>
                  <label>
                    Severity
                    <select className={u.field} name="severity" defaultValue="Minor">
                      {data.options.severities.map(value => (
                        <option key={value}>{value}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Service
                    <select className={u.field} name="service">
                      {data.options.services.map(value => (
                        <option key={value}>{value}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Region
                    <select className={u.field} name="region">
                      <option value="">Unspecified</option>
                      {data.options.regions.map(value => (
                        <option key={value}>{value}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className={s.threeCols}>
                  <label>
                    Customers affected
                    <input className={u.field} name="affected" type="number" min={0} defaultValue={0} />
                  </label>
                  <label>
                    Owner
                    <select className={u.field} name="owner" defaultValue={data.me}>
                      {data.owners.map(owner => (
                        <option key={owner.id} value={owner.id}>
                          {owner.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Escalation channel
                    <input className={u.field} name="channel" maxLength={60} placeholder="#inc-sync" />
                  </label>
                </div>
                <label>
                  Initial note (internal)
                  <textarea className={`${u.field} ${s.textarea}`} name="note" maxLength={2000} />
                </label>
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}>
                  <button type="button" className={u.btn} disabled={busy} onClick={() => setDialog(null)}>
                    Cancel
                  </button>
                  <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>
                    {busy ? 'Declaring…' : 'Declare incident'}
                  </button>
                </div>
              </form>
            ) : null}

            {dialog.kind === 'update' && target && data ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  const f = read(event.currentTarget);
                  void submit(`incidents/${encodeURIComponent(target.id)}`, 'PATCH', {action: 'update', status: f.status, severity: f.severity, affectedCustomers: f.affected, note: f.note?.trim() || undefined, customerFacing: f.customer === 'on'}, `${target.code} updated.`);
                }}>
                <h2 id="dialog-title">
                  {target.code} · {target.title}
                </h2>
                <p>
                  {target.service} · {target.region ?? 'No region'} · owner {target.owner ?? '—'}
                </p>
                <div className={s.history}>
                  {(detail?.updates ?? []).map(update => (
                    <div key={update.id}>
                      {update.body}
                      <small>
                        {update.authorName} · {stamp(update.createdAt)}
                        {update.customerFacing ? ' · customer update' : ''}
                        {update.statusTo ? ` · ${STATUS_LABEL[update.statusTo]}` : ''}
                      </small>
                    </div>
                  ))}
                  {detail && !detail.updates.length ? <span className={s.muted}>No updates posted yet.</span> : null}
                </div>
                {target.status !== 'RESOLVED' ? (
                  <>
                    <div className={s.threeCols}>
                      <label>
                        Status
                        <select className={u.field} name="status" defaultValue={target.status}>
                          {data.options.statuses.map(value => (
                            <option key={value} value={value}>
                              {STATUS_LABEL[value]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Severity
                        <select className={u.field} name="severity" defaultValue={target.severity}>
                          {data.options.severities.map(value => (
                            <option key={value}>{value}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Customers affected
                        <input className={u.field} name="affected" type="number" min={0} defaultValue={target.affectedCustomers} />
                      </label>
                    </div>
                    <label>
                      Update
                      <textarea className={`${u.field} ${s.textarea}`} name="note" maxLength={2000} />
                    </label>
                    <label className={s.check}>
                      <input type="checkbox" name="customer" /> This is a customer-facing update
                    </label>
                  </>
                ) : null}
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}>
                  <button type="button" className={u.btn} disabled={busy} onClick={() => setDialog(null)}>
                    Close
                  </button>
                  {target.status !== 'RESOLVED' ? (
                    <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>
                      {busy ? 'Saving…' : 'Post update'}
                    </button>
                  ) : null}
                </div>
              </form>
            ) : null}

            {(dialog.kind === 'resolve' || dialog.kind === 'customer') && target ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  const f = read(event.currentTarget);
                  const note = f.note?.trim();
                  if (!note) return setFormError('Write the update to record.');
                  void submit(
                    `incidents/${encodeURIComponent(target.id)}`,
                    'PATCH',
                    dialog.kind === 'resolve' ? {action: 'resolve', note, customerFacing: f.customer === 'on'} : {action: 'complete_customer_update', note},
                    dialog.kind === 'resolve' ? `${target.code} resolved.` : `Customer update recorded for ${target.code}.`,
                  );
                }}>
                <h2 id="dialog-title">{dialog.kind === 'resolve' ? `Resolve ${target.code}` : `Complete customer update for ${target.code}`}</h2>
                <p>{dialog.kind === 'resolve' ? `${target.service} returns to operational when this is the last open incident on it.` : 'Record the message customers were given. Publishing to customers is not connected to this page.'}</p>
                <label>
                  {dialog.kind === 'resolve' ? 'Resolution summary' : 'Customer update'}
                  <textarea className={`${u.field} ${s.textarea}`} name="note" maxLength={2000} autoFocus />
                </label>
                {dialog.kind === 'resolve' ? (
                  <label className={s.check}>
                    <input type="checkbox" name="customer" /> Customers have been told it is resolved
                  </label>
                ) : null}
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}>
                  <button type="button" className={u.btn} disabled={busy} onClick={() => setDialog(null)}>
                    Cancel
                  </button>
                  <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>
                    {busy ? 'Saving…' : dialog.kind === 'resolve' ? 'Resolve incident' : 'Record update'}
                  </button>
                </div>
              </form>
            ) : null}

            {dialog.kind === 'uptime' ? (
              <div>
                <h2 id="dialog-title">How service health is calculated</h2>
                <p>
                  Status comes from incidents staff declare: a Critical incident marks its service as an outage, and a Major or Minor incident marks it as degraded. The API row also reflects a live database check.
                </p>
                <p>
                  Uptime for the last 30 days counts time under a Critical incident as fully down and time under a Major incident as half down. Minor incidents do not reduce uptime. There is no automated monitoring behind these figures yet.
                </p>
                <div className={u.dialogActions}>
                  <button className={`${u.btn} ${u.primary}`} onClick={() => setDialog(null)} autoFocus>
                    Done
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </StaffShell>
  );
}
