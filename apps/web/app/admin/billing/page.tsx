'use client';

import GeoScopeBar from '@/components/admin/geo-scope-bar';
import {readGeoScope, withGeo} from '@/lib/geo-scope';

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  BarChart3,
  Calendar,
  ChevronRight,
  Clock,
  CircleAlert,
  CreditCard,
  Download,
  FileText,
  MoreHorizontal,
  PieChart,
  Plus,
  ShieldCheck,
  TriangleAlert,
  Users,
} from 'lucide-react';
import AdminShell from '@/components/admin/admin-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import u from '../users/users.module.css';
import s from './billing.module.css';

type InvoiceStatus = 'PENDING' | 'PAID' | 'OVERDUE' | 'FAILED' | 'REFUND_REQUESTED' | 'REFUNDED' | 'VOID';
type Invoice = {
  id: string;
  number: string;
  userId: string;
  customerName: string;
  customerEmail: string;
  planId: string | null;
  amountCents: number;
  status: InvoiceStatus;
  description: string;
  issuedAt: string;
  dueAt: string;
  paidAt: string | null;
};
type Plan = {id: string; name: string; priceCents: number};
type Overview = {
  available: boolean;
  ledger: boolean;
  months: number;
  kpis: {
    mrrCents: number;
    mrrChange: number | null;
    activeSubscriptions: number;
    activeChange: number | null;
    pastDue: number;
    overdueInvoices: number;
    lapsedSubscriptions: number;
    collectedCents: number;
    collectedChange: number | null;
  };
  series: {month: string; mrrCents: number; paymentsCents: number}[];
  health: {total: number; paid: number; pending: number; failed: number};
  nextRun: {at: string; subscriptions: number} | null;
  invoices: Invoice[];
  exceptions: Invoice[];
  planRevenue: {id: string; name: string; mrrCents: number; collectedCents: number}[];
  plans: Plan[];
  accounts: {id: string; email: string; name: string}[];
};
type Dialog = {kind: 'create'} | {kind: 'invoice'; invoice: Invoice} | {kind: 'confirm'; title: string; body: string; action: string; run: () => Promise<void>} | null;

const STATUS: Record<InvoiceStatus, {label: string; className: string}> = {
  PAID: {label: 'Paid', className: s.paid},
  PENDING: {label: 'Pending', className: s.pending},
  OVERDUE: {label: 'Overdue', className: s.overdue},
  FAILED: {label: 'Failed', className: s.failed},
  REFUND_REQUESTED: {label: 'Refund requested', className: s.refund},
  REFUNDED: {label: 'Refunded', className: s.refunded},
  VOID: {label: 'Void', className: s.void},
};
const ACTIONS: {action: string; label: string; from: InvoiceStatus[]; confirm?: string}[] = [
  {action: 'mark_paid', label: 'Mark as paid', from: ['PENDING', 'OVERDUE', 'FAILED']},
  {action: 'mark_failed', label: 'Mark payment failed', from: ['PENDING', 'OVERDUE']},
  {action: 'void', label: 'Void invoice', from: ['PENDING', 'OVERDUE', 'FAILED'], confirm: 'A voided invoice cannot be collected or reopened.'},
  {action: 'request_refund', label: 'Request refund', from: ['PAID']},
  {action: 'approve_refund', label: 'Approve refund', from: ['REFUND_REQUESTED'], confirm: 'Another administrator must approve a refund. This records the refund in the ledger; it does not move money.'},
  {action: 'reject_refund', label: 'Reject refund', from: ['REFUND_REQUESTED']},
];

const money = (cents: number) =>
  `$${(cents / 100).toLocaleString(undefined, {minimumFractionDigits: cents % 100 === 0 ? 0 : 2, maximumFractionDigits: 2})}`;
const moneyFull = (cents: number) => `$${(cents / 100).toLocaleString(undefined, {minimumFractionDigits: 2, maximumFractionDigits: 2})}`;
const shortDate = (value: string) => new Date(value).toLocaleDateString([], {month: 'short', day: 'numeric', year: 'numeric'});
function trend(change: number | null, label: string) {
  if (change === null) return {className: s.flat, text: `No previous data ${label}`};
  if (Math.abs(change) < 0.5) return {className: s.flat, text: `0% ${label}`};
  return {className: change > 0 ? s.up : s.down, text: `${change > 0 ? '↑' : '↓'} ${Math.abs(change).toFixed(0)}% ${label}`};
}
async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(withGeo(`/api/operations/${path}`, method === 'GET' ? readGeoScope() : {countryCode: '', regionCode: ''}), {
    method,
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fadmin%2Fbilling');
    throw new Error('Sign in to continue.');
  }
  const result = await response.json().catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok)
    throw new Error(result.error || (response.status === 403 ? 'Administrator access is required.' : 'Unable to complete the operation.'));
  return result;
}

function RevenueChart({series}: {series: Overview['series']}) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 760;
  const H = 270;
  const pad = {l: 62, r: 14, t: 12, b: 36};
  const rawMax = Math.max(...series.flatMap(point => [point.mrrCents, point.paymentsCents]), 1000);
  const unit = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const max = [1, 2, 2.5, 5, 10].map(step => step * unit).find(value => value >= rawMax * 1.05) || rawMax * 1.1;
  const x = (index: number) => pad.l + (series.length > 1 ? (index / (series.length - 1)) * (W - pad.l - pad.r) : 0);
  const y = (value: number) => pad.t + (1 - value / max) * (H - pad.t - pad.b);
  const path = (key: 'mrrCents' | 'paymentsCents') => series.map((point, index) => `${index ? 'L' : 'M'}${x(index)},${y(point[key])}`).join('');
  const area = (key: 'mrrCents' | 'paymentsCents') => `${path(key)}L${x(series.length - 1)},${y(0)}L${x(0)},${y(0)}Z`;
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  return (
    <div style={{position: 'relative'}} className={s.chartWrap}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label="Monthly recurring revenue and total payments by month"
        onMouseLeave={() => setHover(null)}
        onMouseMove={event => {
          const box = event.currentTarget.getBoundingClientRect();
          const px = ((event.clientX - box.left) / box.width) * W;
          const index = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (series.length - 1));
          setHover(index >= 0 && index < series.length ? index : null);
        }}>
        {ticks.map(tick => (
          <g key={tick}>
            <line x1={pad.l} x2={W - pad.r} y1={y(max * tick)} y2={y(max * tick)} stroke="#e8edf5" />
            <text x={pad.l - 8} y={y(max * tick) + 4} textAnchor="end" fontSize="11.5" fill="#5d6d86">
              {money(max * tick)}
            </text>
          </g>
        ))}
        <path d={area('mrrCents')} fill="#2f8cf0" opacity="0.14" />
        <path d={area('paymentsCents')} fill="#2cc7b8" opacity="0.14" />
        <path d={path('mrrCents')} fill="none" stroke="#1f73e8" strokeWidth="2.2" />
        <path d={path('paymentsCents')} fill="none" stroke="#12ad9c" strokeWidth="2.2" />
        {series.map((point, index) => (
          <g key={point.month}>
            <circle cx={x(index)} cy={y(point.mrrCents)} r="3.4" fill="#1f73e8" />
            <circle cx={x(index)} cy={y(point.paymentsCents)} r="3.4" fill="#12ad9c" />
            <text x={x(index)} y={H - 10} textAnchor={index === 0 ? 'start' : index === series.length - 1 ? 'end' : 'middle'} fontSize="11.5" fill="#5d6d86">
              {new Date(`${point.month}-01T00:00:00`).toLocaleDateString([], {month: 'short', year: series.length <= 6 || index === 0 || point.month.endsWith('-01') ? '2-digit' : undefined})}
            </text>
          </g>
        ))}
        {hover !== null ? <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} stroke="#132341" strokeOpacity="0.3" /> : null}
      </svg>
      {hover !== null && series[hover] ? (
        <div className={s.tip} style={{left: `${Math.min(72, Math.max(2, (x(hover) / W) * 100 - 8))}%`}}>
          <b>{new Date(`${series[hover]!.month}-01T00:00:00`).toLocaleDateString([], {month: 'long', year: 'numeric'})}</b>
          <div>
            <span style={{color: '#1f73e8'}}>●</span> MRR: {moneyFull(series[hover]!.mrrCents)}
          </div>
          <div>
            <span style={{color: '#12ad9c'}}>●</span> Payments: {moneyFull(series[hover]!.paymentsCents)}
          </div>
        </div>
      ) : null}
      <div className={s.legend}>
        <span>
          <i style={{background: '#2f8cf0'}} />
          Monthly Recurring Revenue (MRR)
        </span>
        <span>
          <i style={{background: '#12ad9c'}} />
          Total Payments
        </span>
      </div>
    </div>
  );
}

export default function BillingAndRevenuePage() {
  const [data, setData] = useState<Overview | null>(null);
  const [me, setMe] = useState<{name: string} | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [months, setMonths] = useState(12);
  const [planView, setPlanView] = useState<'mrr' | 'collected'>('mrr');
  const [showAll, setShowAll] = useState(false);
  const [rowMenu, setRowMenu] = useState<string | null>(null);
  const [menuPos, setMenuPos] = useState({x: 0, y: 0, up: false});
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [planPick, setPlanPick] = useState('');
  const [amountText, setAmountText] = useState('');
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const notify = useCallback((message: string) => {
    setToast(message);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 6000);
  }, []);

  const load = useCallback(async () => {
    setError('');
    try {
      const [overview, summary] = await Promise.all([api(`billing-overview?months=${months}`), api('summary')]);
      setData(overview);
      setMe({name: summary.user?.name || 'Administrator'});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load billing.');
    } finally {
      setLoading(false);
    }
  }, [months]);
  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const close = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('[data-menu-root]')) return;
      setRowMenu(null);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setRowMenu(null);
        setDialog(null);
      }
    };
    document.addEventListener('click', close);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('click', close);
      document.removeEventListener('keydown', key);
    };
  }, []);

  const kpis = data?.kpis;
  const invoices = data?.invoices ?? [];
  const visibleInvoices = showAll ? invoices : invoices.slice(0, 6);
  const planTotal = (data?.planRevenue ?? []).reduce((sum, plan) => sum + (planView === 'mrr' ? plan.mrrCents : plan.collectedCents), 0);
  const health = data?.health;
  const healthParts = health && health.total
    ? [
        {label: 'Successful Payments', value: health.paid, color: '#1f8cf0'},
        {label: 'Pending Payments', value: health.pending, color: '#f7b731'},
        {label: 'Failed or Overdue', value: health.failed, color: '#e5483b'},
      ]
    : [];

  async function runAction(invoice: Invoice, action: string, success: string) {
    try {
      await api(`invoices/${encodeURIComponent(invoice.id)}`, 'PATCH', {action});
      setDialog(null);
      await load();
      notify(`${success} Recorded in the audit trail.`);
    } catch (e) {
      setDialog(null);
      notify(e instanceof Error ? e.message : 'The action could not be completed.');
    }
  }
  function askAction(invoice: Invoice, item: (typeof ACTIONS)[number]) {
    if (!item.confirm && item.action !== 'mark_paid') {
      void runAction(invoice, item.action, `${invoice.number}: ${item.label.toLowerCase()}.`);
      return;
    }
    setDialog({
      kind: 'confirm',
      title: `${item.label}: ${invoice.number}`,
      body: item.confirm ?? `Record ${invoice.number} (${moneyFull(invoice.amountCents)}) as paid? This updates the ledger only; it does not charge anyone.`,
      action: item.label,
      run: () => runAction(invoice, item.action, `${invoice.number}: ${item.label.toLowerCase()}.`),
    });
  }

  async function submitInvoice(form: FormData) {
    setBusy(true);
    setFormError('');
    try {
      const amount = Number(form.get('amount'));
      const result = await api('invoices', 'POST', {
        userId: String(form.get('userId') || ''),
        planId: String(form.get('planId') || '') || undefined,
        amountCents: Math.round(amount * 100),
        dueDate: String(form.get('dueDate') || ''),
        description: String(form.get('description') || '').trim() || undefined,
      });
      setDialog(null);
      await load();
      notify(`Invoice ${result.number} created and recorded in the audit trail.`);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to create the invoice.');
    } finally {
      setBusy(false);
    }
  }

  function exportCsv() {
    if (!data) return;
    const rows: string[][] = [
      ['Invoice', 'Customer', 'Email (masked)', 'Plan', 'Amount', 'Status', 'Issued', 'Due', 'Paid'],
      ...data.invoices.map(inv => [
        inv.number,
        inv.customerName,
        `${inv.customerEmail.slice(0, 1)}***@${inv.customerEmail.split('@')[1] ?? ''}`,
        data.plans.find(plan => plan.id === inv.planId)?.name ?? '',
        (inv.amountCents / 100).toFixed(2),
        STATUS[inv.status].label,
        inv.issuedAt,
        inv.dueAt,
        inv.paidAt ?? '',
      ]),
      [],
      ['Month', 'MRR', 'Payments'],
      ...data.series.map(point => [point.month, (point.mrrCents / 100).toFixed(2), (point.paymentsCents / 100).toFixed(2)]),
    ];
    const blob = new Blob([rows.map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(',')).join('\n')], {type: 'text/csv'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'billing-report.csv';
    link.click();
    URL.revokeObjectURL(link.href);
    notify('Billing report exported (customer emails masked).');
  }

  const defaultDue = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
  const cards = [
    {label: 'Monthly Recurring Revenue', value: kpis ? money(kpis.mrrCents) : '—', icon: BarChart3, bg: '#e4eefc', fg: '#2a5db8', t: trend(kpis?.mrrChange ?? null, 'vs. last month')},
    {label: 'Active Subscriptions', value: kpis ? kpis.activeSubscriptions.toLocaleString() : '—', icon: Users, bg: '#dcf5ea', fg: '#0a8a62', t: trend(kpis?.activeChange ?? null, 'vs. last month')},
    {
      label: 'Past Due',
      value: kpis ? kpis.pastDue.toLocaleString() : '—',
      icon: TriangleAlert,
      bg: '#fde4e5',
      fg: '#c63a3f',
      t: {className: kpis && kpis.pastDue > 0 ? s.down : s.flat, text: kpis ? `${kpis.overdueInvoices} overdue invoice${kpis.overdueInvoices === 1 ? '' : 's'} · ${kpis.lapsedSubscriptions} lapsed subscription${kpis.lapsedSubscriptions === 1 ? '' : 's'}` : ''},
    },
    {label: 'Payments This Month', value: kpis ? money(kpis.collectedCents) : '—', icon: CreditCard, bg: '#ece4fb', fg: '#6b43c9', t: trend(kpis?.collectedChange ?? null, 'vs. last month')},
  ];

  return (
    <AdminShell
      active="billing"
      adminName={me?.name || 'Administrator'}
      adminRole={me ? 'Admin' : 'Verifying access'}
      alerts={(data?.exceptions.length ?? 0) + (kpis?.lapsedSubscriptions ?? 0)}
      searchLabel="Search users, teams, files, invoices…"
      onBell={() => notify(kpis ? `${data?.exceptions.length ?? 0} billing exception${data?.exceptions.length === 1 ? '' : 's'} and ${kpis.lapsedSubscriptions} lapsed subscription${kpis.lapsedSubscriptions === 1 ? '' : 's'}.` : 'No new notifications.')}>
      <GeoScopeBar scope={readGeoScope()} page="billing" />
      <div className={u.page}>
        <div className={u.heading}>
          <div>
            <h1>Billing &amp; Revenue</h1>
            <p>Subscriptions, invoices, payment health, and plan revenue</p>
          </div>
          <div className={u.actions}>
            <button
              className={`${u.btn} ${u.primary}`}
              disabled={!data?.ledger}
              onClick={() => {
                setFormError('');
                setPlanPick('');
                setAmountText('');
                setDialog({kind: 'create'});
              }}>
              <Plus size={16} /> Create Invoice
            </button>
            <button className={u.btn} disabled={!data} onClick={exportCsv}>
              <Download size={16} /> Export Report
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
        {data && !data.available ? <div className={u.error}>Subscription data is not available in this environment.</div> : null}

        <div className={u.kpis}>
          {cards.map(({label, value, icon: Icon, bg, fg, t}) => (
            <div key={label} className={`${u.card} ${u.kpi}`}>
              <div className={u.kpiIcon} style={{background: bg, color: fg, width: 56, height: 56, borderRadius: '50%'}}>
                <Icon size={26} />
              </div>
              <div>
                <span>{label}</span>
                <strong>{loading ? '—' : value}</strong>
                <small className={`${s.trend} ${t.className}`}>{t.text}</small>
              </div>
            </div>
          ))}
        </div>

        <div className={s.row1}>
          <section className={`${u.card} ${s.panel}`} aria-label="Revenue overview">
            <div className={s.panelHead}>
              <div>
                <h3>
                  <BarChart3 size={18} style={{verticalAlign: '-3px', color: '#1f5fbf'}} /> Revenue Overview
                </h3>
                <p>Monthly recurring revenue (MRR) from subscription records and payments recorded in the invoice ledger.</p>
              </div>
              <select className={u.field} aria-label="Date range" value={months} onChange={event => setMonths(Number(event.target.value))}>
                <option value={6}>Last 6 months</option>
                <option value={12}>Last 12 months</option>
              </select>
            </div>
            {data ? <RevenueChart series={data.series} /> : <div className={u.empty}>{loading ? 'Loading revenue…' : 'No revenue data.'}</div>}
          </section>

          <section className={`${u.card} ${s.panel}`} aria-label="Payment health">
            <div className={s.panelHead}>
              <div>
                <h3>
                  <ShieldCheck size={18} style={{verticalAlign: '-3px', color: '#1f5fbf'}} /> Payment Health
                </h3>
                <p>Invoice outcomes over the last 90 days</p>
              </div>
            </div>
            {health && health.total ? (
              <div className={s.healthBody}>
                <div className={s.donut}>
                  <svg viewBox="0 0 42 42" width="150" height="150" role="img" aria-label="Payment outcomes">
                    <circle cx="21" cy="21" r="15.9155" fill="none" stroke="#eef2f8" strokeWidth="6" />
                    {(() => {
                      let offset = 25;
                      return healthParts.map(part => {
                        const length = (part.value / health.total) * 100;
                        const circle = <circle key={part.label} cx="21" cy="21" r="15.9155" fill="none" stroke={part.color} strokeWidth="6" strokeDasharray={`${length} ${100 - length}`} strokeDashoffset={offset} />;
                        offset -= length;
                        return circle;
                      });
                    })()}
                  </svg>
                  <div className={s.donutCenter}>
                    <div>
                      <b>{Math.round((health.paid / health.total) * 100)}%</b>
                      <small>Successful payments</small>
                    </div>
                  </div>
                </div>
                <div>
                  {healthParts.map(part => (
                    <div key={part.label} className={s.healthRow}>
                      <i style={{background: part.color}} />
                      <span>{part.label}</span>
                      <b>
                        {((part.value / health.total) * 100).toFixed(1)}%<small>{part.value.toLocaleString()}</small>
                      </b>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className={u.empty}>{loading ? 'Loading…' : 'No invoices issued in the last 90 days.'}</div>
            )}
            <div className={s.nextRun}>
              <Calendar size={22} color="#1f5fbf" />
              <div>
                <b>Next Renewal</b>
                <small>{data?.nextRun ? new Date(data.nextRun.at).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'}) : 'No upcoming renewals scheduled'}</small>
              </div>
              {data?.nextRun ? (
                <strong>
                  {Math.max(0, Math.ceil((new Date(data.nextRun.at).getTime() - Date.now()) / 86400000))} days
                  <small style={{display: 'block', color: '#71819b', fontWeight: 400}}>{data.nextRun.subscriptions} subscription{data.nextRun.subscriptions === 1 ? '' : 's'}</small>
                </strong>
              ) : null}
            </div>
          </section>
        </div>

        <div className={s.row2}>
          <section className={`${u.card} ${s.panel}`} aria-label="Recent invoices">
            <div className={s.panelHead}>
              <h3>
                <FileText size={18} style={{verticalAlign: '-3px', color: '#1f5fbf'}} /> Recent Invoices
              </h3>
              <button className={s.linkBtn} onClick={() => setShowAll(value => !value)}>
                {showAll ? 'Show fewer' : 'View all'}
              </button>
            </div>
            <div className={`${u.tableWrap} ${showAll ? s.scroll : ''}`} style={{margin: 0}}>
              <table className={`${u.table} ${s.compact}`} style={{minWidth: 0}}>
                <thead>
                  <tr>
                    <th>Invoice #</th>
                    <th>Customer</th>
                    <th>Plan</th>
                    <th>Amount</th>
                    <th>Date</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleInvoices.map(invoice => (
                    <tr key={invoice.id}>
                      <td>
                        <button className={s.linkBtn} onClick={() => setDialog({kind: 'invoice', invoice})}>
                          {invoice.number}
                        </button>
                      </td>
                      <td className={s.ellipsis} title={invoice.customerName}>
                        {invoice.customerName}
                      </td>
                      <td>{data?.plans.find(plan => plan.id === invoice.planId)?.name ?? '—'}</td>
                      <td>{moneyFull(invoice.amountCents)}</td>
                      <td>{shortDate(invoice.issuedAt)}</td>
                      <td>
                        <span className={`${s.status} ${STATUS[invoice.status].className}`}>{STATUS[invoice.status].label}</span>
                      </td>
                      <td>
                        <span className={u.rowMenuWrap} data-menu-root>
                          <button
                            className={u.iconBtn}
                            aria-label={`Actions for ${invoice.number}`}
                            aria-haspopup="menu"
                            aria-expanded={rowMenu === invoice.id}
                            onClick={event => {
                              const rect = event.currentTarget.getBoundingClientRect();
                              setMenuPos({x: Math.max(8, rect.right - 214), y: rect.bottom + 4, up: rect.bottom > window.innerHeight - 300});
                              setRowMenu(rowMenu === invoice.id ? null : invoice.id);
                            }}>
                            <MoreHorizontal size={17} />
                          </button>
                          {rowMenu === invoice.id ? (
                            <div
                              className={u.menu}
                              role="menu"
                              style={menuPos.up ? {position: 'fixed', left: menuPos.x, top: 'auto', right: 'auto', bottom: window.innerHeight - menuPos.y + 36} : {position: 'fixed', left: menuPos.x, top: menuPos.y, right: 'auto'}}>
                              <button role="menuitem" onClick={() => { setRowMenu(null); setDialog({kind: 'invoice', invoice}); }}>
                                View details
                              </button>
                              {ACTIONS.map(item => (
                                <button key={item.action} role="menuitem" disabled={!item.from.includes(invoice.status)} onClick={() => { setRowMenu(null); askAction(invoice, item); }}>
                                  {item.label}
                                </button>
                              ))}
                            </div>
                          ) : null}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {loading ? <div className={u.empty}>Loading invoices…</div> : null}
              {!loading && !invoices.length ? <div className={u.empty}>{data?.ledger === false ? 'The invoice ledger is not available in this environment.' : 'No invoices yet. Use Create Invoice to issue the first one.'}</div> : null}
            </div>
          </section>

          <section className={`${u.card} ${s.panel}`} aria-label="Plan revenue">
            <div className={s.panelHead}>
              <h3>
                <PieChart size={18} style={{verticalAlign: '-3px', color: '#1f5fbf'}} /> Plan Revenue
              </h3>
              <select className={u.field} aria-label="Plan revenue view" value={planView} onChange={event => setPlanView(event.target.value as 'mrr' | 'collected')}>
                <option value="mrr">Recurring (MRR)</option>
                <option value="collected">Collected this month</option>
              </select>
            </div>
            {(data?.planRevenue ?? []).map((plan, index) => {
              const value = planView === 'mrr' ? plan.mrrCents : plan.collectedCents;
              const share = planTotal ? (value / planTotal) * 100 : 0;
              return (
                <div key={plan.id} className={s.planRow}>
                  <b>{plan.name.length > 12 ? plan.name.split(' ')[0] : plan.name}</b>
                  <span className={s.bar} role="img" aria-label={`${plan.name} ${share.toFixed(1)} percent`}>
                    <span style={{width: `${Math.max(share, share > 0 ? 3 : 0)}%`, background: ['#12ad9c', '#2f8cf0', '#1f5fbf', '#102039'][index % 4]}} />
                  </span>
                  <em>{money(value)}</em>
                  <em>{share.toFixed(1)}%</em>
                </div>
              );
            })}
            {!loading && !(data?.planRevenue ?? []).length ? <div className={u.empty}>No plans found.</div> : null}
            <p className={s.note}>{planView === 'mrr' ? 'MRR counts subscriptions whose paid period has not ended.' : 'Collected counts invoices marked paid this month.'}</p>
          </section>

          <section className={`${u.card} ${s.panel}`} aria-label="Billing exceptions">
            <div className={s.panelHead}>
              <h3>
                <TriangleAlert size={18} style={{verticalAlign: '-3px', color: '#e5483b'}} /> Billing Exceptions
              </h3>
            </div>
            {(data?.exceptions ?? []).slice(0, 5).map(invoice => {
              const refund = invoice.status === 'REFUND_REQUESTED';
              const label = invoice.status === 'FAILED' ? 'Failed payment' : invoice.status === 'OVERDUE' ? 'Overdue invoice' : 'Refund review';
              return (
                <button key={invoice.id} className={s.exception} onClick={() => setDialog({kind: 'invoice', invoice})}>
                  <span className={s.exIcon} style={{background: refund ? '#fff1dc' : '#fde4e5', color: refund ? '#d98a00' : '#c63a3f'}}>
                    {refund ? <Clock size={18} /> : <CircleAlert size={18} />}
                  </span>
                  <span className={s.exBody}>
                    <b style={{color: refund ? '#b86800' : '#c63a3f'}}>{label}</b>
                    <small>{invoice.customerName}</small>
                    <small>Invoice {invoice.number}</small>
                  </span>
                  <span className={s.exAmount}>
                    <small>{shortDate(invoice.dueAt)}</small>
                    <b>{moneyFull(invoice.amountCents)}</b>
                  </span>
                  <ChevronRight size={15} />
                </button>
              );
            })}
            {!loading && !(data?.exceptions ?? []).length ? <div className={u.empty}>No failed, overdue or refund items.</div> : null}
            {(data?.kpis.lapsedSubscriptions ?? 0) > 0 ? (
              <p className={s.note}>{data?.kpis.lapsedSubscriptions} subscription{data?.kpis.lapsedSubscriptions === 1 ? ' has' : 's have'} an ended paid period with no renewal and count as past due.</p>
            ) : null}
          </section>
        </div>
      </div>

      {toast ? (
        <div className={u.toast} role="status">
          {toast}
        </div>
      ) : null}

      {dialog ? (
        <div className={u.scrim} onClick={() => !busy && setDialog(null)}>
          <div className={u.dialog} style={{width: 'min(520px, 100%)'}} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={containDialogFocus} onClick={event => event.stopPropagation()}>
            {dialog.kind === 'create' ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  void submitInvoice(new FormData(event.currentTarget));
                }}>
                <h2 id="dialog-title">Create invoice</h2>
                <p>Adds an invoice to the ledger. It does not charge the customer or send an email.</p>
                <label>
                  Customer account
                  <select className={u.field} name="userId" required autoFocus defaultValue="">
                    <option value="" disabled>
                      Select an account…
                    </option>
                    {(data?.accounts ?? []).map(account => (
                      <option key={account.id} value={account.id}>
                        {account.name} ({account.email})
                      </option>
                    ))}
                  </select>
                </label>
                <div className={s.fieldRow}>
                  <label>
                    Plan (optional)
                    <select
                      className={u.field}
                      name="planId"
                      value={planPick}
                      onChange={event => {
                        setPlanPick(event.target.value);
                        const plan = data?.plans.find(item => item.id === event.target.value);
                        if (plan) setAmountText((plan.priceCents / 100).toFixed(2));
                      }}>
                      <option value="">No plan</option>
                      {(data?.plans ?? []).map(plan => (
                        <option key={plan.id} value={plan.id}>
                          {plan.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Amount (USD)
                    <input className={u.field} name="amount" type="number" step="0.01" min="0.01" max="1000000" required value={amountText} onChange={event => setAmountText(event.target.value)} />
                  </label>
                </div>
                <label>
                  Due date
                  <input className={u.field} name="dueDate" type="date" required defaultValue={defaultDue} />
                </label>
                <label>
                  Description (optional)
                  <input className={u.field} name="description" maxLength={200} />
                </label>
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}>
                  <button type="button" className={u.btn} onClick={() => setDialog(null)} disabled={busy}>
                    Cancel
                  </button>
                  <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>
                    {busy ? 'Creating…' : 'Create invoice'}
                  </button>
                </div>
              </form>
            ) : null}

            {dialog.kind === 'invoice' ? (
              <div>
                <h2 id="dialog-title">{dialog.invoice.number}</h2>
                <p>Invoice details</p>
                <dl className={u.detail}>
                  <dt>Customer</dt>
                  <dd>
                    {dialog.invoice.customerName}
                    <br />
                    {dialog.invoice.customerEmail}
                  </dd>
                  <dt>Plan</dt>
                  <dd>{data?.plans.find(plan => plan.id === dialog.invoice.planId)?.name ?? '—'}</dd>
                  <dt>Amount</dt>
                  <dd>{moneyFull(dialog.invoice.amountCents)}</dd>
                  <dt>Status</dt>
                  <dd>{STATUS[dialog.invoice.status].label}</dd>
                  <dt>Issued</dt>
                  <dd>{new Date(dialog.invoice.issuedAt).toLocaleString()}</dd>
                  <dt>Due</dt>
                  <dd>{new Date(dialog.invoice.dueAt).toLocaleDateString()}</dd>
                  <dt>Paid</dt>
                  <dd>{dialog.invoice.paidAt ? new Date(dialog.invoice.paidAt).toLocaleString() : '—'}</dd>
                  {dialog.invoice.description ? (
                    <>
                      <dt>Note</dt>
                      <dd>{dialog.invoice.description}</dd>
                    </>
                  ) : null}
                </dl>
                <p className={s.note}>Actions update the ledger and are recorded in the audit trail. They do not move money.</p>
                <div className={s.actionRow}>
                  {ACTIONS.filter(item => item.from.includes(dialog.invoice.status)).map(item => (
                    <button key={item.action} className={u.btn} onClick={() => askAction(dialog.invoice, item)}>
                      {item.label}
                    </button>
                  ))}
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
                      } finally {
                        setBusy(false);
                      }
                    }}>
                    {busy ? 'Working…' : dialog.action}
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
