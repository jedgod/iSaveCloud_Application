'use client';

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  CircleAlert,
  CircleCheck,
  CreditCard,
  Database,
  Info,
  KeyRound,
  Link2,
  Mail,
  Plus,
  Puzzle,
  ScanLine,
  TriangleAlert,
  BarChart3,
  Copy,
  ChevronRight,
} from 'lucide-react';
import AdminShell from '@/components/admin/admin-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import u from '../users/users.module.css';
import s from './integrations.module.css';

type ServiceStatus = 'Connected' | 'Needs Attention' | 'Not configured';
type Service = {
  key: string;
  name: string;
  purpose: string;
  status: ServiceStatus;
  settings: {name: string; set: boolean}[];
  lastActivity: string | null;
};
type Webhook = {
  id: string;
  name: string;
  endpoint: string;
  createdAt: string;
  status: 'Connected' | 'Needs Attention' | 'Not tested';
  lastDeliveryAt: string | null;
  lastError: string | null;
};
type Overview = {
  kpis: {connected: number; healthy: number; attention: number; eventsToday: number; eventsChange: number | null};
  services: Service[];
  webhooks: Webhook[];
  delivery: {total: number; successRate: number | null; series: {hour: string; success: number; failed: number; retried: number}[]};
  failedQueue: {id: string; webhookId: string; event: string; endpoint: string; retries: number; lastAttempt: string; error: string | null; canRetry: boolean}[];
  activity: {id: string; time: string; integration: string; event: string; status: 'Success' | 'Failed'; details: string}[];
  signing: {masked: string; rotatedAt: string};
};
type Dialog =
  | {kind: 'add'}
  | {kind: 'service'; service: Service}
  | {kind: 'webhook'; webhook: Webhook}
  | {kind: 'confirm'; title: string; body: string; action: string; run: () => Promise<void>}
  | {kind: 'secret'; secret: string}
  | null;

const SERVICE_ICON: Record<string, {icon: typeof CreditCard; bg: string; fg: string}> = {
  billing: {icon: CreditCard, bg: '#ece4fb', fg: '#6b43c9'},
  email: {icon: Mail, bg: '#e4eefc', fg: '#2a5db8'},
  storage: {icon: Database, bg: '#dff1fb', fg: '#1976a8'},
  ocr: {icon: ScanLine, bg: '#dcf5ea', fg: '#0a8a62'},
  passkeys: {icon: KeyRound, bg: '#fff1dc', fg: '#d98a00'},
};

function relative(value: string | null) {
  if (!value) return 'No activity yet';
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));
  for (const [size, name] of [
    [86400, 'day'],
    [3600, 'hour'],
    [60, 'minute'],
  ] as [number, string][]) {
    if (seconds >= size) {
      const n = Math.floor(seconds / size);
      return `${n} ${name}${n === 1 ? '' : 's'} ago`;
    }
  }
  return 'Just now';
}
function statusClass(status: string) {
  return status === 'Connected' ? s.connected : status === 'Needs Attention' ? s.attention : status === 'Not tested' ? s.untested : s.off;
}
async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(`/api/operations/${path}`, {
    method,
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fadmin%2Fintegrations');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok) throw new Error(result.error || (response.status === 403 ? 'Administrator access is required.' : 'Unable to complete the operation.'));
  return result;
}

function DeliveryChart({series}: {series: Overview['delivery']['series']}) {
  const W = 320;
  const H = 150;
  const pad = {l: 28, r: 4, t: 6, b: 20};
  const rawMax = Math.max(...series.map(hour => hour.success + hour.failed + hour.retried), 3);
  const step = rawMax <= 5 ? 1 : rawMax <= 10 ? 2 : rawMax <= 30 ? 5 : Math.pow(10, Math.floor(Math.log10(rawMax)));
  const max = Math.ceil(rawMax / step) * step;
  const slot = (W - pad.l - pad.r) / series.length;
  const y = (value: number) => pad.t + (1 - value / max) * (H - pad.t - pad.b);
  const ticks = Array.from({length: max / step + 1}, (_, index) => index * step);
  return (
    <div className={s.chartWrap}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Webhook deliveries per hour">
        {ticks.map(tick => (
          <g key={tick}>
            <line x1={pad.l} x2={W - pad.r} y1={y(tick)} y2={y(tick)} stroke="#e8edf5" />
            <text x={pad.l - 5} y={y(tick) + 3.5} textAnchor="end" fontSize="9.5" fill="#5d6d86">
              {tick}
            </text>
          </g>
        ))}
        {series.map((hour, index) => {
          let base = 0;
          const x = pad.l + index * slot + slot * 0.15;
          const width = slot * 0.7;
          return (
            <g key={hour.hour}>
              {(
                [
                  ['success', '#12ad6a'],
                  ['retried', '#c5cfde'],
                  ['failed', '#e5483b'],
                ] as const
              ).map(([key, color]) => {
                const value = hour[key];
                if (!value) return null;
                const top = y(base + value);
                const bottom = y(base);
                base += value;
                return <rect key={key} x={x} y={top} width={width} height={Math.max(0, bottom - top)} fill={color} />;
              })}
              {index % 6 === 0 ? (
                <text x={x + width / 2} y={H - 6} textAnchor="middle" fontSize="9.5" fill="#5d6d86">
                  {new Date(hour.hour).toLocaleTimeString([], {hour: 'numeric'})}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default function IntegrationsPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [me, setMe] = useState<{name: string} | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 6000);
  }, []);

  const load = useCallback(async () => {
    setError('');
    try {
      const [overview, summary] = await Promise.all([api('integrations-overview'), api('summary')]);
      setData(overview);
      setMe({name: summary.user?.name || 'Administrator'});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load integrations.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDialog(null);
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, []);

  async function sendTest(webhook: Webhook) {
    setBusy(true);
    try {
      const result = await api(`webhooks/${encodeURIComponent(webhook.id)}/test`, 'POST');
      await load();
      notify(result.ok ? `Test event delivered to ${webhook.name} (HTTP ${result.status}).` : `Test event to ${webhook.name} failed: ${result.error}`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Unable to send the test event.');
    } finally {
      setBusy(false);
      setDialog(null);
    }
  }
  async function retry(item: Overview['failedQueue'][number]) {
    try {
      const result = await api(`deliveries/${encodeURIComponent(item.id)}/retry`, 'POST');
      await load();
      notify(result.ok ? `${item.event} delivered to ${item.endpoint} on retry.` : `Retry failed: ${result.error}`);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Unable to retry the event.');
    }
  }
  async function submitAdd(form: FormData) {
    setBusy(true);
    setFormError('');
    try {
      await api('records', 'POST', {kind: 'webhook', payload: {name: String(form.get('name') || '').trim(), url: String(form.get('url') || '').trim()}});
      setDialog(null);
      await load();
      notify('Webhook endpoint added and recorded in the audit trail. Send a test event to verify it.');
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to add the endpoint.');
    } finally {
      setBusy(false);
    }
  }

  const kpis = data?.kpis;
  const total = (data?.delivery.total ?? 0) > 0;
  const trend = useMemo(() => {
    const change = kpis?.eventsChange ?? null;
    if (change === null) return {cls: s.flat, text: 'No prior period'};
    if (Math.abs(change) < 0.5) return {cls: s.flat, text: '0% vs. previous 24h'};
    return {cls: change > 0 ? s.up : s.down, text: `${change > 0 ? '↑' : '↓'} ${Math.abs(change).toFixed(0)}% vs. previous 24h`};
  }, [kpis]);

  return (
    <AdminShell
      active="integrations"
      adminName={me?.name || 'Administrator'}
      adminRole={me ? 'Admin' : 'Verifying access'}
      alerts={kpis?.attention ?? 0}
      searchLabel="Search users, files, settings, or help…"
      onBell={() => notify(kpis ? `${kpis.attention} integration${kpis.attention === 1 ? '' : 's'} need${kpis.attention === 1 ? 's' : ''} attention.` : 'No new notifications.')}>
      <div className={u.page}>
        <div className={u.heading}>
          <div>
            <h1>Integrations</h1>
            <p>Connect iSaveCloud to identity, monitoring, and workflow services</p>
          </div>
          <div className={u.actions}>
            <button
              className={`${u.btn} ${u.primary}`}
              disabled={!data}
              onClick={() => {
                setFormError('');
                setDialog({kind: 'add'});
              }}>
              <Plus size={16} /> Add Integration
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

        <div className={u.kpis}>
          {[
            {label: 'Connected Integrations', value: kpis?.connected, icon: Puzzle, bg: '#e4eefc', fg: '#2a5db8', sub: 'Configured services and webhook endpoints'},
            {label: 'Healthy Integrations', value: kpis?.healthy, icon: CircleCheck, bg: '#dcf5ea', fg: '#0a8a62', sub: 'No failing deliveries'},
            {label: 'Needs Attention', value: kpis?.attention, icon: TriangleAlert, bg: '#fff1dc', fg: '#d98a00', sub: 'Partial setup or a failed test'},
            {label: 'Webhook Events Today', value: kpis?.eventsToday, icon: BarChart3, bg: '#e4eefc', fg: '#2a5db8', sub: trend.text, cls: trend.cls},
          ].map(({label, value, icon: Icon, bg, fg, sub, cls}) => (
            <div key={label} className={`${u.card} ${u.kpi}`}>
              <div className={u.kpiIcon} style={{background: bg, color: fg, width: 52, height: 52, borderRadius: '10px'}}>
                <Icon size={24} />
              </div>
              <div>
                <span>{label}</span>
                <strong>{loading || value === undefined ? '—' : value.toLocaleString()}</strong>
                <small className={`${s.trend} ${cls ?? s.flat}`}>{sub}</small>
              </div>
            </div>
          ))}
        </div>

        <div className={s.layout}>
          <div style={{display: 'grid', gap: 12}}>
            <section className={`${u.card} ${s.panel}`} aria-label="Service integrations">
              <div className={s.panelHead}>
                <h3>Service Integrations</h3>
              </div>
              <div className={s.grid}>
                {(data?.services ?? []).map(service => {
                  const look = SERVICE_ICON[service.key] ?? {icon: Puzzle, bg: '#e4eefc', fg: '#2a5db8'};
                  const Icon = look.icon;
                  return (
                    <div key={service.key} className={s.card}>
                      <span className={s.icon} style={{background: look.bg, color: look.fg}}>
                        <Icon size={22} />
                      </span>
                      <h4>{service.name}</h4>
                      <p>{service.purpose}</p>
                      <span className={`${s.pill} ${statusClass(service.status)}`}>
                        {service.status === 'Connected' ? <CircleCheck size={13} /> : service.status === 'Needs Attention' ? <TriangleAlert size={13} /> : <Info size={13} />}
                        {service.status === 'Connected' ? 'Configured' : service.status}
                      </span>
                      <span className={s.last}>
                        Last activity
                        <b>{relative(service.lastActivity)}</b>
                      </span>
                      <button className={s.manage} onClick={() => setDialog({kind: 'service', service})}>
                        Manage <ChevronRight size={13} style={{verticalAlign: '-2px'}} />
                      </button>
                    </div>
                  );
                })}
                {(data?.webhooks ?? []).map(webhook => (
                  <div key={webhook.id} className={s.card}>
                    <span className={s.icon} style={{background: '#ece4fb', color: '#6b43c9'}}>
                      <Link2 size={22} />
                    </span>
                    <h4>{webhook.name}</h4>
                    <p>Webhook endpoint · {webhook.endpoint}</p>
                    <span className={`${s.pill} ${statusClass(webhook.status)}`}>
                      {webhook.status === 'Connected' ? <CircleCheck size={13} /> : webhook.status === 'Needs Attention' ? <TriangleAlert size={13} /> : <Info size={13} />}
                      {webhook.status}
                    </span>
                    <span className={s.last}>
                      Last delivery
                      <b>{relative(webhook.lastDeliveryAt)}</b>
                    </span>
                    <button className={s.manage} onClick={() => setDialog({kind: 'webhook', webhook})}>
                      Manage <ChevronRight size={13} style={{verticalAlign: '-2px'}} />
                    </button>
                  </div>
                ))}
              </div>
              {!loading && !(data?.webhooks ?? []).length ? <p className={s.note}>No webhook endpoints yet. Use Add Integration to register one.</p> : null}
            </section>

            <section className={`${u.card} ${s.panel}`} aria-label="Recent integration activity">
              <div className={s.panelHead}>
                <h3>Recent Integration Activity</h3>
              </div>
              <div className={u.tableWrap} style={{margin: 0}}>
                <table className={`${u.table} ${s.compact}`} style={{minWidth: 0}}>
                  <thead>
                    <tr>
                      <th>Time</th>
                      <th>Integration</th>
                      <th>Event</th>
                      <th>Status</th>
                      <th>Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(data?.activity ?? []).map(item => (
                      <tr key={item.id}>
                        <td>{relative(item.time)}</td>
                        <td>{item.integration}</td>
                        <td>{item.event}</td>
                        <td>
                          <span className={`${s.result} ${item.status === 'Success' ? s.ok : s.failed}`}>{item.status}</span>
                        </td>
                        <td className={s.details} title={item.details}>
                          {item.details}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!loading && !(data?.activity ?? []).length ? <div className={u.empty}>No integration activity yet.</div> : null}
              </div>
            </section>
          </div>

          <aside style={{display: 'grid', gap: 12}} aria-label="Webhook delivery, failed events and credentials">
            <section className={`${u.card} ${s.panel}`} aria-label="Webhook delivery">
              <div className={s.panelHead}>
                <h3>Webhook Delivery</h3>
                <span className={s.last}>Last 24 hours</span>
              </div>
              <div className={s.bigNumbers}>
                <div>
                  <strong>{(data?.delivery.total ?? 0).toLocaleString()}</strong>
                  <small>events sent</small>
                </div>
                <div className={s.rate}>
                  <strong>{data?.delivery.successRate == null ? '—' : `${data.delivery.successRate.toFixed(1)}%`}</strong>
                  <small>success rate</small>
                </div>
              </div>
              <div className={s.legend}>
                <span>
                  <i style={{background: '#12ad6a'}} />
                  Successful
                </span>
                <span>
                  <i style={{background: '#e5483b'}} />
                  Failed
                </span>
                <span>
                  <i style={{background: '#c5cfde'}} />
                  Retried
                </span>
              </div>
              {data ? <DeliveryChart series={data.delivery.series} /> : <div className={u.empty}>{loading ? 'Loading…' : 'No data.'}</div>}
              {!total && !loading ? <p className={s.note}>Deliveries appear here when you send a test event to an endpoint. Automatic delivery of application events is not enabled yet.</p> : null}
            </section>

            <section className={`${u.card} ${s.panel}`} aria-label="Failed events queue">
              <div className={s.panelHead}>
                <h3>Failed Events Queue</h3>
              </div>
              {(data?.failedQueue ?? []).map(item => (
                <div key={item.id} className={s.queueRow}>
                  <div>
                    <b>
                      <CircleAlert size={13} color="#e5483b" style={{verticalAlign: '-2px'}} /> {item.event}
                    </b>
                    <small title={item.error ?? undefined}>
                      {item.endpoint} · {item.retries} attempt{item.retries === 1 ? '' : 's'} · {relative(item.lastAttempt)}
                    </small>
                  </div>
                  <button className={s.retry} disabled={!item.canRetry} title={item.canRetry ? undefined : 'The endpoint was removed'} onClick={() => void retry(item)}>
                    Retry
                  </button>
                </div>
              ))}
              {!loading && !(data?.failedQueue ?? []).length ? <div className={u.empty}>No failed events.</div> : null}
            </section>

            <section className={`${u.card} ${s.panel}`} aria-label="API credentials">
              <div className={s.panelHead}>
                <h3>API Credentials</h3>
              </div>
              <b style={{fontSize: 12.5}}>Webhook Signing Secret</b>
              <div className={s.last}>Used to verify the signature on webhook payloads</div>
              <div className={s.secret}>
                <code aria-label="Masked signing secret">{data?.signing.masked ?? '—'}</code>
                <button
                  className={s.rotate}
                  disabled={!data}
                  onClick={() =>
                    setDialog({
                      kind: 'confirm',
                      title: 'Rotate signing secret',
                      body: 'A new secret replaces the current one immediately. Receivers still verifying with the old secret will reject new events until you update them. The new secret is shown once.',
                      action: 'Rotate secret',
                      run: async () => {
                        const result = await api('webhook-secret/rotate', 'POST', {confirm: true});
                        await load();
                        setDialog({kind: 'secret', secret: result.secret});
                      },
                    })
                  }>
                  Rotate
                </button>
              </div>
              <p className={s.note}>Last rotated {relative(data?.signing.rotatedAt ?? null)}. Credentials for connected services (such as RevenueCat or Resend) are set in the server environment and are never shown here.</p>
            </section>
          </aside>
        </div>
      </div>

      {toast ? (
        <div className={u.toast} role="status">
          {toast}
        </div>
      ) : null}

      {dialog ? (
        <div className={u.scrim} onClick={() => !busy && dialog.kind !== 'secret' && setDialog(null)}>
          <div className={u.dialog} style={{width: 'min(540px, 100%)'}} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={containDialogFocus} onClick={event => event.stopPropagation()}>
            {dialog.kind === 'add' ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  void submitAdd(new FormData(event.currentTarget));
                }}>
                <h2 id="dialog-title">Add integration</h2>
                <p>Register a webhook endpoint that can receive signed events. Services such as billing, email and storage are connected through the server environment, so they appear above automatically once configured.</p>
                <label>
                  Name
                  <input className={u.field} name="name" required maxLength={120} placeholder="e.g. Slack alerts" autoFocus />
                </label>
                <label>
                  Endpoint URL
                  <input className={u.field} name="url" type="url" required placeholder="https://example.com/webhooks/isavecloud" />
                </label>
                <p className={s.note} style={{marginTop: -4, marginBottom: 12}}>HTTPS only, without credentials or query strings. Addresses on private or internal networks are refused when an event is sent.</p>
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}>
                  <button type="button" className={u.btn} onClick={() => setDialog(null)} disabled={busy}>
                    Cancel
                  </button>
                  <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>
                    {busy ? 'Adding…' : 'Add endpoint'}
                  </button>
                </div>
              </form>
            ) : null}

            {dialog.kind === 'service' ? (
              <div>
                <h2 id="dialog-title">{dialog.service.name}</h2>
                <p>{dialog.service.purpose}</p>
                <dl className={u.detail}>
                  <dt>Status</dt>
                  <dd>{dialog.service.status === 'Connected' ? 'Configured' : dialog.service.status}</dd>
                  <dt>Last activity</dt>
                  <dd>{relative(dialog.service.lastActivity)}</dd>
                </dl>
                <b style={{fontSize: 12.5}}>Required server settings</b>
                <ul className={s.checklist} style={{marginTop: 6}}>
                  {dialog.service.settings.map(setting => (
                    <li key={setting.name}>
                      <code>{setting.name}</code>
                      <span style={{color: setting.set ? '#0a8a62' : '#c63a3f', fontWeight: 600}}>{setting.set ? 'Set' : 'Missing'}</span>
                    </li>
                  ))}
                </ul>
                <p className={s.note}>Configured means the settings are present. The connection itself is not tested from here. Values are managed in the server environment and are never displayed or changed in this console.</p>
                <div className={u.dialogActions}>
                  <button className={`${u.btn} ${u.primary}`} onClick={() => setDialog(null)} autoFocus>
                    Close
                  </button>
                </div>
              </div>
            ) : null}

            {dialog.kind === 'webhook' ? (
              <div>
                <h2 id="dialog-title">{dialog.webhook.name}</h2>
                <p>Webhook endpoint</p>
                <dl className={u.detail}>
                  <dt>Endpoint</dt>
                  <dd>{dialog.webhook.endpoint}</dd>
                  <dt>Status</dt>
                  <dd>{dialog.webhook.status}</dd>
                  <dt>Added</dt>
                  <dd>{new Date(dialog.webhook.createdAt).toLocaleString()}</dd>
                  <dt>Last delivery</dt>
                  <dd>{relative(dialog.webhook.lastDeliveryAt)}</dd>
                  {dialog.webhook.lastError ? (
                    <>
                      <dt>Last error</dt>
                      <dd>{dialog.webhook.lastError}</dd>
                    </>
                  ) : null}
                </dl>
                <p className={s.note}>The full URL is hidden. Test events are signed with the webhook signing secret.</p>
                <div className={s.actionRow}>
                  <button
                    className={u.btn}
                    onClick={() =>
                      setDialog({
                        kind: 'confirm',
                        title: `Disconnect ${dialog.webhook.name}`,
                        body: 'The endpoint stops receiving events and is removed from this list. Its delivery history stays in the activity log. This cannot be undone.',
                        action: 'Disconnect',
                        run: async () => {
                          await api(`webhooks/${encodeURIComponent(dialog.webhook.id)}`, 'DELETE');
                          setDialog(null);
                          await load();
                          notify(`${dialog.webhook.name} disconnected and recorded in the audit trail.`);
                        },
                      })
                    }>
                    Disconnect
                  </button>
                  <button className={u.btn} disabled={busy} onClick={() => void sendTest(dialog.webhook)}>
                    {busy ? 'Sending…' : 'Send test event'}
                  </button>
                  <button className={`${u.btn} ${u.primary}`} onClick={() => setDialog(null)} autoFocus>
                    Close
                  </button>
                </div>
              </div>
            ) : null}

            {dialog.kind === 'confirm' ? (
              <div>
                <h2 id="dialog-title">{dialog.title}</h2>
                <p>{dialog.body}</p>
                <div className={u.dialogActions}>
                  <button className={u.btn} onClick={() => setDialog(null)} disabled={busy} autoFocus>
                    Cancel
                  </button>
                  <button
                    className={`${u.btn} ${u.primary}`}
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        await dialog.run();
                      } catch (e) {
                        setDialog(null);
                        notify(e instanceof Error ? e.message : 'The action could not be completed.');
                      } finally {
                        setBusy(false);
                      }
                    }}>
                    {busy ? 'Working…' : dialog.action}
                  </button>
                </div>
              </div>
            ) : null}

            {dialog.kind === 'secret' ? (
              <div>
                <h2 id="dialog-title">New signing secret</h2>
                <p>Copy it now. It is shown only once and cannot be retrieved later. Update every receiver that verifies webhook signatures.</p>
                <div className={s.secretBox}>{dialog.secret}</div>
                <div className={u.dialogActions}>
                  <button
                    className={u.btn}
                    onClick={() => {
                      void navigator.clipboard?.writeText(dialog.secret);
                      notify('Signing secret copied.');
                    }}>
                    <Copy size={14} /> Copy
                  </button>
                  <button className={`${u.btn} ${u.primary}`} onClick={() => setDialog(null)} autoFocus>
                    Done
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </AdminShell>
  );
}
