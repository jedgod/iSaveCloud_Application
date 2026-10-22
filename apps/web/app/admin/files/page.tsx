'use client';

import GeoScopeBar from '@/components/admin/geo-scope-bar';
import {readGeoScope, withGeo} from '@/lib/geo-scope';

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Biohazard,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clock,
  Download,
  File as FileIcon,
  FileText,
  Globe,
  History,
  Link2,
  Lock,
  MoreHorizontal,
  Pencil,
  Scale,
  ScanSearch,
  Search,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import AdminShell from '@/components/admin/admin-shell';
import {containDialogFocus} from '@/lib/dialog-focus';
import u from '../users/users.module.css';
import f from './files.module.css';

type Scope = 'Public Link' | 'Shared' | 'Restricted';
type Scan = 'Clean' | 'Pending' | 'Quarantined';
type Share = {
  id: string;
  public: boolean;
  risky: boolean;
  accessPolicy: string;
  expiresAt: string;
  downloadAllowed: boolean;
  accessCount: number;
};
type FileRow = {
  id: string;
  name: string;
  type: string;
  owner: string;
  team: string | null;
  location: string;
  sizeBytes: number;
  scope: Scope;
  risky: boolean;
  scan: Scan;
  sensitivity: string;
  modifiedAt: string;
  shares: Share[];
};
type Policy = {
  linkScope: 'internal' | 'team' | 'public';
  linkExpiryDays: number;
  downloads: 'restricted' | 'allowed';
  allowPublicLinks: boolean;
  retentionYears: number;
  malwareScan: boolean;
  sensitiveReview: boolean;
  legalHold: boolean;
  changeReview: boolean;
};
type Pending = {
  id: string;
  ownerId: string;
  requestedBy: string;
  payload: {changes: Partial<Policy>; note: string};
  createdAt: string;
};
type Overview = {
  available: boolean;
  kpis: {
    files: number;
    filesLast30Days: number;
    storageBytes: number;
    sharedLinks: number;
    sharedLinksLast30Days: number;
    publicLinks: number;
    publicLinksLast30Days: number;
    riskyLinks: number;
    quarantine: number;
  };
  files: FileRow[];
  teams: {id: string; name: string}[];
  activity: {id: string; action: string; actor: string; file: string | null; time: string}[];
  scan: {lastScanAt: string | null; scanned: number; total: number};
  policy: Policy;
  pending: Pending[];
  audit: {id: string; actor: string; action: string; target: string; time: string}[];
  admin: boolean;
};
type Tab = 'all' | 'shared' | 'public' | 'quarantined' | 'recent';
type Dialog =
  | {kind: 'details'; file: FileRow}
  | {kind: 'risky'}
  | {kind: 'audit'}
  | {kind: 'policy'}
  | {kind: 'review'; changes: Partial<Policy>; title: string}
  | {kind: 'confirm'; title: string; body: string; action: string; run: () => Promise<void>}
  | null;

const TYPE_COLORS: Record<string, string> = {
  PDF: '#e5483b',
  XLSX: '#1d8a4c',
  XLS: '#1d8a4c',
  CSV: '#1d8a4c',
  ZIP: '#8793a6',
  DOCX: '#2b6fd6',
  DOC: '#2b6fd6',
  PPTX: '#d8542a',
  FIG: '#7c4dff',
  TXT: '#6b7b93',
};
const ACTIVITY_LABEL: Record<string, string> = {
  SECURE_SHARE_CREATED: 'Share link created',
  SHARE_CREATED: 'Share link created',
  SHARE_REVOKED: 'Link revoked',
  SHARE_EXTENDED: 'Link extended',
  FILE_REQUEST_CREATED: 'File requested',
};
const SCOPE_CLASS: Record<Scope, string> = {
  'Public Link': f.scopePublic,
  Shared: f.scopeShared,
  Restricted: f.scopeRestricted,
};
const RETENTION_LABEL = (years: number) =>
  years === 0 ? 'Indefinite' : `${years} year${years === 1 ? '' : 's'}`;

function maskEmail(email: string) {
  if (!email.includes('@')) return email;
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}•••••@${domain}`;
}
function relative(value: string | null) {
  if (!value) return 'Never';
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
function formatSize(bytes: number) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
function compact(value: number) {
  return new Intl.NumberFormat(undefined, {notation: 'compact', maximumFractionDigits: 1}).format(value);
}
function describeChange(key: string, value: unknown) {
  switch (key) {
    case 'linkScope':
      return `Default link scope: ${value === 'internal' ? 'Internal only' : value === 'team' ? 'Team only' : 'Public'}`;
    case 'linkExpiryDays':
      return `Link expiration: ${value} days`;
    case 'downloads':
      return `Downloads: ${value === 'restricted' ? 'Restricted' : 'Allowed'}`;
    case 'allowPublicLinks':
      return `Public links: ${value ? 'Allowed' : 'Off'}`;
    case 'retentionYears':
      return `Retention schedule: ${RETENTION_LABEL(Number(value))}`;
    case 'malwareScan':
      return `Malware scan on upload: ${value ? 'Enabled' : 'Disabled'}`;
    case 'sensitiveReview':
      return `Sensitive content review: ${value ? 'Enabled' : 'Disabled'}`;
    case 'legalHold':
      return `Legal hold: ${value ? 'Enabled' : 'Disabled'}`;
    case 'changeReview':
      return `Change review workflow: ${value ? 'Required' : 'Not required'}`;
    default:
      return `${key}: ${String(value)}`;
  }
}
async function api(path: string, method = 'GET', body?: unknown) {
  const response = await fetch(withGeo(`/api/operations/${path}`, method === 'GET' ? readGeoScope() : {countryCode: '', regionCode: ''}), {
    method,
    headers: body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  if (response.status === 401) {
    window.location.assign('/login?redirectTo=%2Fadmin%2Ffiles');
    throw new Error('Sign in to continue.');
  }
  const result = await response
    .json()
    .catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok)
    throw new Error(
      result.error ||
        (response.status === 403 ? 'You do not have permission for this action.' : 'Unable to complete the operation.'),
    );
  return result;
}

export default function FilesAndSharingPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [me, setMe] = useState<{id: string; name: string; role: string} | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [tab, setTab] = useState<Tab>('all');
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [teamFilter, setTeamFilter] = useState('');
  const [scopeFilter, setScopeFilter] = useState('');
  const [scanFilter, setScanFilter] = useState('');
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(0);
  const [rowMenu, setRowMenu] = useState<string | null>(null);
  const [menuPos, setMenuPos] = useState({x: 0, y: 0, up: false});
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
      const [overview, summary] = await Promise.all([api('files-overview'), api('summary')]);
      setData(overview);
      setMe({
        id: summary.user?.id || '',
        name: summary.user?.name || 'Administrator',
        role: summary.user?.role || 'ADMIN',
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load files.');
    } finally {
      setLoading(false);
    }
  }, []);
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

  const admin = Boolean(data?.admin);
  const files = useMemo(() => data?.files ?? [], [data]);
  const types = useMemo(() => Array.from(new Set(files.map(file => file.type))).sort(), [files]);

  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    const weekAgo = Date.now() - 7 * 24 * 3600 * 1000;
    return files.filter(file => {
      if (tab === 'shared' && file.scope === 'Restricted') return false;
      if (tab === 'public' && file.scope !== 'Public Link') return false;
      if (tab === 'quarantined' && file.scan !== 'Quarantined') return false;
      if (tab === 'recent' && new Date(file.modifiedAt).getTime() < weekAgo) return false;
      if (typeFilter && file.type !== typeFilter) return false;
      if (teamFilter && (teamFilter === 'none' ? file.team : file.team !== teamFilter)) return false;
      if (scopeFilter && file.scope !== scopeFilter) return false;
      if (scanFilter && file.scan !== scanFilter) return false;
      return !term || file.name.toLowerCase().includes(term) || file.owner.toLowerCase().includes(term);
    });
  }, [files, tab, query, typeFilter, teamFilter, scopeFilter, scanFilter]);

  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const start = safePage * pageSize;
  const pageRows = rows.slice(start, start + pageSize);
  const anyFilter = Boolean(query || typeFilter || teamFilter || scopeFilter || scanFilter);
  useEffect(() => setPage(0), [tab, query, typeFilter, teamFilter, scopeFilter, scanFilter, pageSize]);

  const riskyFiles = useMemo(() => files.filter(file => file.risky), [files]);
  const counts = useMemo(
    () => ({
      shared: files.filter(file => file.scope !== 'Restricted').length,
      public: files.filter(file => file.scope === 'Public Link').length,
      quarantined: files.filter(file => file.scan === 'Quarantined').length,
      recent: files.filter(file => new Date(file.modifiedAt).getTime() > Date.now() - 7 * 24 * 3600 * 1000).length,
    }),
    [files],
  );

  async function mutate(path: string, body: unknown, success: string) {
    try {
      await api(path, 'PATCH', body);
      await load();
      notify(success);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'The action could not be completed.');
    }
  }

  function askQuarantine(file: FileRow, quarantine: boolean) {
    setDialog({
      kind: 'confirm',
      title: quarantine ? 'Quarantine file' : 'Release file from quarantine',
      body: quarantine
        ? `Quarantining "${file.name}" hides it from its owner and blocks access to it. Existing links stop working until it is released.`
        : `Release "${file.name}"? It becomes available to its owner again.`,
      action: quarantine ? 'Quarantine' : 'Release',
      run: () =>
        mutate(
          `files/${encodeURIComponent(file.id)}`,
          {action: quarantine ? 'quarantine' : 'release'},
          quarantine ? 'File quarantined and recorded in the audit trail.' : 'File released and recorded in the audit trail.',
        ),
    });
  }

  function askRevoke(file: FileRow, share: Share) {
    setDialog({
      kind: 'confirm',
      title: 'Revoke share link',
      body: `Revoke the ${share.public ? 'public' : 'shared'} link to "${file.name}"? People using it lose access immediately.`,
      action: 'Revoke link',
      run: () => mutate(`shares/${encodeURIComponent(share.id)}`, {action: 'revoke'}, 'Link revoked and recorded in the audit trail.'),
    });
  }

  async function submitReview(changes: Partial<Policy>, note: string) {
    setBusy(true);
    setFormError('');
    try {
      await api('records', 'POST', {kind: 'policy_change', payload: {changes, note}});
      await load();
      setDialog(null);
      notify('Change submitted. It takes effect after another administrator approves it.');
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Unable to submit the change.');
    } finally {
      setBusy(false);
    }
  }

  async function decide(record: Pending, decision: 'APPROVED' | 'REJECTED') {
    try {
      await api(`records/${encodeURIComponent(record.id)}/decision`, 'POST', {decision});
      await load();
      notify(decision === 'APPROVED' ? 'Change approved and applied. It appears in the audit trail.' : 'Change rejected.');
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Unable to record the decision.');
    }
  }

  function exportCsv() {
    const header = ['Name', 'Type', 'Owner (masked)', 'Team', 'Location', 'Size', 'Sharing scope', 'Risky link', 'Scan status', 'Last modified'];
    const lines = rows.map(file =>
      [
        file.name,
        file.type,
        maskEmail(file.owner),
        file.team || '',
        file.location,
        formatSize(file.sizeBytes),
        file.scope,
        file.risky ? 'Yes' : 'No',
        file.scan,
        file.modifiedAt,
      ]
        .map(cell => `"${String(cell).replace(/"/g, '""')}"`)
        .join(','),
    );
    const blob = new Blob([[header.join(','), ...lines].join('\n')], {type: 'text/csv'});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'files-sharing-audit.csv';
    link.click();
    URL.revokeObjectURL(link.href);
    notify(`Exported ${rows.length} files (owner emails masked).`);
  }

  const policy = data?.policy;
  const kpis = data?.kpis;
  const pendingMine = (record: Pending) => record.ownerId === me?.id;

  function Toggle({checked, label, onChange}: {checked: boolean; label: string; onChange: (value: boolean) => void}) {
    return (
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        className={f.toggle}
        disabled={!admin}
        title={admin ? undefined : 'Only administrators can change policy'}
        onClick={() => onChange(!checked)}
      />
    );
  }

  const requestChange = (changes: Partial<Policy>, title: string) => {
    setFormError('');
    setDialog({kind: 'review', changes, title});
  };

  return (
    <AdminShell
      active="files"
      adminName={me?.name || 'Administrator'}
      adminRole={me ? (admin ? 'Admin' : 'Staff') : 'Verifying access'}
      alerts={(kpis?.riskyLinks ?? 0) + (data?.pending.length ?? 0)}
      search={query}
      onSearch={setQuery}
      searchLabel="Search files, users, teams, or settings…"
      onBell={() =>
        notify(
          kpis
            ? `${kpis.riskyLinks} risky public link${kpis.riskyLinks === 1 ? '' : 's'} and ${data?.pending.length ?? 0} policy change${data?.pending.length === 1 ? '' : 's'} awaiting review.`
            : 'No new notifications.',
        )
      }>
      <GeoScopeBar scope={readGeoScope()} page="files" />
      <div className={u.page}>
        <div className={u.heading}>
          <div>
            <h1>Files &amp; Sharing</h1>
            <p>Govern file access, shared links, and retention</p>
          </div>
          <div className={u.actions}>
            <button className={u.btn} onClick={() => setDialog({kind: 'risky'})} disabled={!data}>
              <ShieldAlert size={16} /> Review Risky Shares
              {kpis && kpis.riskyLinks > 0 ? <span className={f.risk}>({kpis.riskyLinks})</span> : null}
            </button>
            <button className={`${u.btn} ${u.primary}`} onClick={exportCsv} disabled={!rows.length}>
              <Download size={16} /> Export Audit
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
        {data && !data.available ? (
          <div className={u.error} role="status">
            File storage tables are not available in this environment, so no files can be listed yet.
          </div>
        ) : null}

        <div className={u.layout}>
          <div>
            <div className={u.kpis}>
              {[
                {label: 'Files Stored', value: kpis?.files, sub: `+${kpis?.filesLast30Days ?? 0} in last 30 days`, icon: FileText, bg: '#e4eefc', fg: '#2a5db8', trend: 'up'},
                {label: 'Shared Links', value: kpis?.sharedLinks, sub: `+${kpis?.sharedLinksLast30Days ?? 0} in last 30 days`, icon: Link2, bg: '#e4eefc', fg: '#2a5db8', trend: 'up'},
                {label: 'Public Links', value: kpis?.publicLinks, sub: `${kpis?.riskyLinks ?? 0} flagged as risky`, icon: Globe, bg: '#e4eefc', fg: '#2a5db8', trend: (kpis?.riskyLinks ?? 0) > 0 ? 'warn' : 'up'},
                {label: 'Quarantine', value: kpis?.quarantine, sub: 'Files held for review', icon: Biohazard, bg: '#fde4e5', fg: '#c63a3f', trend: 'up'},
              ].map(({label, value, sub, icon: Icon, bg, fg, trend}) => (
                <div key={label} className={`${u.card} ${u.kpi}`}>
                  <div className={u.kpiIcon} style={{background: bg, color: fg}}>
                    <Icon size={22} />
                  </div>
                  <div>
                    <span>{label}</span>
                    <strong>{loading || value === undefined ? '—' : compact(value)}</strong>
                    <small className={`${f.kpiTrend} ${trend === 'warn' ? f.warn : f.up}`}>{sub}</small>
                  </div>
                </div>
              ))}
            </div>

            <section className={u.card} aria-label="File directory">
              <div className={u.tabs} role="tablist">
                {(
                  [
                    ['all', `All Files (${files.length})`],
                    ['shared', `Shared (${counts.shared})`],
                    ['public', `Public Links (${counts.public})`],
                    ['quarantined', `Quarantined (${counts.quarantined})`],
                    ['recent', `Recently Modified (${counts.recent})`],
                  ] as [Tab, string][]
                ).map(([key, label]) => (
                  <button key={key} role="tab" aria-selected={tab === key} className={u.tab} onClick={() => setTab(key)}>
                    {label}
                  </button>
                ))}
              </div>

              <div className={u.filters}>
                <label className={`${u.field} ${u.searchBox}`}>
                  <Search size={16} />
                  <input
                    aria-label="Search files by name or owner"
                    placeholder="Search files by name or owner…"
                    value={query}
                    onChange={event => setQuery(event.target.value)}
                  />
                </label>
                <select className={u.field} aria-label="Filter by file type" value={typeFilter} onChange={event => setTypeFilter(event.target.value)}>
                  <option value="">All File Types</option>
                  {types.map(type => (
                    <option key={type}>{type}</option>
                  ))}
                </select>
                <select className={u.field} aria-label="Filter by team" value={teamFilter} onChange={event => setTeamFilter(event.target.value)}>
                  <option value="">All Teams</option>
                  <option value="none">No team</option>
                  {(data?.teams ?? []).map(team => (
                    <option key={team.id}>{team.name}</option>
                  ))}
                </select>
                <select className={u.field} aria-label="Filter by sharing scope" value={scopeFilter} onChange={event => setScopeFilter(event.target.value)}>
                  <option value="">All Sharing</option>
                  <option>Public Link</option>
                  <option>Shared</option>
                  <option>Restricted</option>
                </select>
                <select className={u.field} aria-label="Filter by scan status" value={scanFilter} onChange={event => setScanFilter(event.target.value)}>
                  <option value="">All Scan Status</option>
                  <option>Clean</option>
                  <option>Pending</option>
                  <option>Quarantined</option>
                </select>
                {anyFilter ? (
                  <button
                    className={u.link}
                    onClick={() => {
                      setQuery('');
                      setTypeFilter('');
                      setTeamFilter('');
                      setScopeFilter('');
                      setScanFilter('');
                    }}>
                    Clear filters
                  </button>
                ) : null}
              </div>

              <div className={u.tableWrap}>
                <table className={u.table}>
                  <thead>
                    <tr>
                      <th>Name</th>
                      <th>Type</th>
                      <th>Owner</th>
                      <th>Location / Team</th>
                      <th>Size</th>
                      <th>Sharing Scope</th>
                      <th>Scan Status</th>
                      <th>Last Modified ↓</th>
                      <th style={{width: 40}} />
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map(file => (
                      <tr key={file.id} className={f.rowClick} onClick={() => setDialog({kind: 'details', file})}>
                        <td>
                          <span className={f.fileName}>
                            <span className={f.fileIcon} style={{background: TYPE_COLORS[file.type] || '#8793a6'}}>
                              {file.type.slice(0, 4)}
                            </span>
                            <span className={f.nameText} title={file.name}>
                              {file.name}
                            </span>
                          </span>
                        </td>
                        <td>{file.type}</td>
                        <td>{maskEmail(file.owner)}</td>
                        <td>
                          {file.location}
                          {file.team ? ` / ${file.team}` : ''}
                        </td>
                        <td>{formatSize(file.sizeBytes)}</td>
                        <td>
                          <span className={`${f.scope} ${SCOPE_CLASS[file.scope]}`}>
                            {file.scope === 'Public Link' ? <Globe size={13} /> : file.scope === 'Shared' ? <Users size={13} /> : <Lock size={13} />}
                            {file.scope}
                            {file.risky ? <CircleAlert size={13} className={f.risk} aria-label="Risky link" /> : null}
                          </span>
                        </td>
                        <td>
                          <span className={`${f.scan} ${file.scan === 'Clean' ? f.clean : file.scan === 'Pending' ? f.pending : f.quarantined}`}>
                            {file.scan === 'Clean' ? <CircleCheck size={15} /> : file.scan === 'Pending' ? <Clock size={15} /> : <CircleAlert size={15} />}
                            {file.scan}
                          </span>
                        </td>
                        <td className={f.dateCell}>{new Date(file.modifiedAt).toLocaleString([], {dateStyle: 'medium', timeStyle: 'short'})}</td>
                        <td onClick={event => event.stopPropagation()}>
                          <span className={u.rowMenuWrap} data-menu-root>
                            <button
                              className={u.iconBtn}
                              aria-label={`Actions for ${file.name}`}
                              aria-haspopup="menu"
                              aria-expanded={rowMenu === file.id}
                              onClick={event => {
                                const rect = event.currentTarget.getBoundingClientRect();
                                setMenuPos({x: Math.max(8, rect.right - 214), y: rect.bottom + 4, up: rect.bottom > window.innerHeight - 260});
                                setRowMenu(rowMenu === file.id ? null : file.id);
                              }}>
                              <MoreHorizontal size={17} />
                            </button>
                            {rowMenu === file.id ? (
                              <div
                                className={u.menu}
                                role="menu"
                                style={
                                  menuPos.up
                                    ? {position: 'fixed', left: menuPos.x, top: 'auto', right: 'auto', bottom: window.innerHeight - menuPos.y + 36}
                                    : {position: 'fixed', left: menuPos.x, top: menuPos.y, right: 'auto'}
                                }>
                                <button role="menuitem" onClick={() => { setRowMenu(null); setDialog({kind: 'details', file}); }}>
                                  View details
                                </button>
                                <button
                                  role="menuitem"
                                  disabled={!file.shares.length}
                                  onClick={() => { setRowMenu(null); setDialog({kind: 'details', file}); }}>
                                  Review sharing links
                                </button>
                                <button
                                  role="menuitem"
                                  disabled={!admin}
                                  title={admin ? undefined : 'Administrators only'}
                                  onClick={() => { setRowMenu(null); askQuarantine(file, file.scan !== 'Quarantined'); }}>
                                  {file.scan === 'Quarantined' ? 'Release from quarantine' : 'Quarantine file'}
                                </button>
                              </div>
                            ) : null}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {loading ? <div className={u.empty}>Loading files…</div> : null}
                {!loading && !rows.length ? (
                  <div className={u.empty}>{anyFilter || tab !== 'all' ? 'No files match these filters.' : 'No files have been stored yet.'}</div>
                ) : null}
              </div>

              <div className={u.bulk}>
                <span className={u.spacer} />
                <span className={u.pager}>
                  Rows per page:
                  <select className={u.field} style={{height: 32}} aria-label="Rows per page" value={pageSize} onChange={event => setPageSize(Number(event.target.value))}>
                    {[10, 25, 50, 100].map(size => (
                      <option key={size}>{size}</option>
                    ))}
                  </select>
                  {rows.length === 0 ? '0' : `${start + 1}–${Math.min(start + pageSize, rows.length)}`} of {rows.length.toLocaleString()}
                  <button className={u.iconBtn} aria-label="Previous page" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
                    <ChevronLeft size={17} />
                  </button>
                  <button className={u.iconBtn} aria-label="Next page" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>
                    <ChevronRight size={17} />
                  </button>
                </span>
              </div>
            </section>
          </div>

          <aside className={u.rail} aria-label="Sharing policy and activity">
            <section className={`${u.card} ${u.railCard}`}>
              <div className={u.railHead}>
                <h3>
                  <ShieldCheck size={17} style={{verticalAlign: '-3px'}} /> Sharing Policy
                </h3>
                <button className={u.btn} style={{height: 30}} disabled={!admin} title={admin ? undefined : 'Administrators only'} onClick={() => { setFormError(''); setDialog({kind: 'policy'}); }}>
                  <Pencil size={13} /> Edit
                </button>
              </div>
              <div style={{color: '#71819b', marginBottom: 6}}>Organization link defaults</div>
              {policy ? (
                <>
                  <div className={f.policyRow}>
                    <Users size={16} />
                    <span>Default link scope</span>
                    <b>{policy.linkScope === 'internal' ? 'Internal only' : policy.linkScope === 'team' ? 'Team only' : 'Public'}</b>
                  </div>
                  <div className={f.policyRow}>
                    <Clock size={16} />
                    <span>Link expiration</span>
                    <b>{policy.linkExpiryDays} days</b>
                  </div>
                  <div className={f.policyRow}>
                    <Download size={16} />
                    <span>Downloads</span>
                    <b>{policy.downloads === 'restricted' ? 'Restricted' : 'Allowed'}</b>
                  </div>
                  <div className={f.policyRow}>
                    <Globe size={16} />
                    <span>Allow public links</span>
                    <b>{policy.allowPublicLinks ? 'On' : 'Off'}</b>
                  </div>
                </>
              ) : (
                <div className={u.empty}>Loading policy…</div>
              )}
              {(data?.pending ?? []).map(record => (
                <div key={record.id} className={f.pendingBox}>
                  <b>Change awaiting approval</b>
                  <small>
                    Requested by {record.requestedBy} · {relative(record.createdAt)}
                    <br />
                    {Object.entries(record.payload.changes).map(([key, value]) => describeChange(key, value)).join(' · ')}
                  </small>
                  <button className={f.smallBtn} disabled={pendingMine(record)} title={pendingMine(record) ? 'Another administrator must review your request' : undefined} onClick={() => void decide(record, 'APPROVED')}>
                    Approve
                  </button>
                  <button className={f.smallBtn} disabled={pendingMine(record)} onClick={() => void decide(record, 'REJECTED')}>
                    Reject
                  </button>
                </div>
              ))}
            </section>

            <section className={`${u.card} ${u.railCard}`}>
              <div className={u.railHead}>
                <h3>
                  <History size={17} style={{verticalAlign: '-3px'}} /> Recent Sharing Activity
                </h3>
              </div>
              {(data?.activity ?? []).map(item => (
                <div key={item.id} className={f.activityRow}>
                  <span className={f.activityIcon}>{item.action === 'SHARE_REVOKED' ? <ShieldAlert size={16} /> : <Link2 size={16} />}</span>
                  <div>
                    <b>{ACTIVITY_LABEL[item.action] || item.action}</b>
                    <small>{item.file || 'File'}</small>
                    <small>by {item.actor}</small>
                  </div>
                  <time>{relative(item.time)}</time>
                </div>
              ))}
              {!loading && !(data?.activity ?? []).length ? <div className={u.empty}>No sharing activity recorded yet.</div> : null}
            </section>
          </aside>
        </div>

        <section className={`${u.card} ${f.retention}`} aria-label="Retention and security">
          <div className={f.retentionHead}>
            <div>
              <h3>
                <ShieldCheck size={18} style={{verticalAlign: '-3px'}} /> Retention &amp; Security
              </h3>
              <p>Manage data retention, scanning, and compliance controls</p>
            </div>
            <button className={u.btn} disabled={!admin} title={admin ? undefined : 'Administrators only'} onClick={() => { setFormError(''); setDialog({kind: 'policy'}); }}>
              <Pencil size={14} /> Edit Settings
            </button>
          </div>
          {policy ? (
            <>
              <div className={f.controls}>
                <div className={f.control}>
                  <h4>
                    <Scale size={16} /> Retention Schedule
                  </h4>
                  <small>Default file retention period</small>
                  <select
                    className={u.field}
                    aria-label="Retention schedule"
                    disabled={!admin}
                    value={policy.retentionYears}
                    onChange={event => requestChange({retentionYears: Number(event.target.value)}, 'Change retention schedule')}>
                    <option value={1}>1 year</option>
                    <option value={3}>3 years</option>
                    <option value={7}>7 years</option>
                    <option value={0}>Indefinite</option>
                  </select>
                </div>
                <div className={f.control}>
                  <h4>
                    <ScanSearch size={16} /> Malware Scan
                  </h4>
                  <small>Scan all files on upload</small>
                  <span className={f.toggleRow}>
                    <Toggle checked={policy.malwareScan} label="Malware scan" onChange={value => requestChange({malwareScan: value}, 'Change malware scanning')} />
                    {policy.malwareScan ? 'Enabled' : 'Disabled'}
                  </span>
                  <small>
                    Last scan: {data?.scan.lastScanAt ? relative(data.scan.lastScanAt) : 'none recorded'} · {data?.scan.scanned ?? 0} of {data?.scan.total ?? 0} scanned
                  </small>
                </div>
                <div className={f.control}>
                  <h4>
                    <FileText size={16} /> Sensitive Content Review
                  </h4>
                  <small>Flag files with personal, financial, or health data</small>
                  <span className={f.toggleRow}>
                    <Toggle checked={policy.sensitiveReview} label="Sensitive content review" onChange={value => requestChange({sensitiveReview: value}, 'Change sensitive content review')} />
                    {policy.sensitiveReview ? 'Enabled' : 'Disabled'}
                  </span>
                </div>
                <div className={f.control}>
                  <h4>
                    <Scale size={16} /> Legal Hold
                  </h4>
                  <small>Preserve files for legal and compliance needs</small>
                  <span className={f.toggleRow}>
                    <Toggle checked={policy.legalHold} label="Legal hold" onChange={value => requestChange({legalHold: value}, 'Change legal hold')} />
                    {policy.legalHold ? 'Enabled' : 'Disabled'}
                  </span>
                </div>
              </div>
              <div className={f.footRow}>
                <div className={f.footItem}>
                  <Pencil size={20} />
                  <div>
                    <b>Change Review Workflow</b>
                    <small>Require another administrator to approve policy changes</small>
                  </div>
                  <span className={f.toggleRow}>
                    <Toggle checked={policy.changeReview} label="Change review workflow" onChange={value => requestChange({changeReview: value}, 'Change the review workflow')} />
                    {policy.changeReview ? 'Required' : 'Off'}
                  </span>
                </div>
                <div className={f.footItem}>
                  <FileIcon size={20} />
                  <div>
                    <b>Audit Trail</b>
                    <small>Every policy change, quarantine and revoked link is recorded</small>
                  </div>
                  <button className={u.btn} style={{height: 32}} onClick={() => setDialog({kind: 'audit'})}>
                    View Audit Logs
                  </button>
                </div>
              </div>
            </>
          ) : null}
        </section>
      </div>

      {toast ? (
        <div className={u.toast} role="status">
          {toast}
        </div>
      ) : null}

      {dialog ? (
        <div className={u.scrim} onClick={() => !busy && setDialog(null)}>
          <div className={u.dialog} style={{width: 'min(560px, 100%)'}} role="dialog" aria-modal="true" aria-labelledby="dialog-title" onKeyDown={containDialogFocus} onClick={event => event.stopPropagation()}>
            {dialog.kind === 'details' ? (
              <div>
                <h2 id="dialog-title">{dialog.file.name}</h2>
                <p>File details and sharing settings</p>
                <dl className={u.detail}>
                  <dt>Type</dt>
                  <dd>{dialog.file.type}</dd>
                  <dt>Owner</dt>
                  <dd>{maskEmail(dialog.file.owner)}</dd>
                  <dt>Location</dt>
                  <dd>
                    {dialog.file.location}
                    {dialog.file.team ? ` / ${dialog.file.team}` : ''}
                  </dd>
                  <dt>Size</dt>
                  <dd>{formatSize(dialog.file.sizeBytes)}</dd>
                  <dt>Sensitivity</dt>
                  <dd>{dialog.file.sensitivity}</dd>
                  <dt>Scan status</dt>
                  <dd>{dialog.file.scan}</dd>
                  <dt>Last modified</dt>
                  <dd>{new Date(dialog.file.modifiedAt).toLocaleString()}</dd>
                </dl>
                <h3 style={{margin: '0 0 8px', fontSize: 14}}>Sharing links</h3>
                <div className={f.shareList}>
                  {dialog.file.shares.map(share => (
                    <div key={share.id} className={`${f.shareItem} ${share.risky ? f.shareRisky : ''}`}>
                      <div>
                        <b>
                          {share.public ? 'Public link' : 'Shared link'}
                          {share.risky ? <span className={f.risk}> · Risky</span> : null}
                        </b>
                        <small>
                          {share.accessPolicy} · expires {new Date(share.expiresAt).toLocaleDateString()} · {share.downloadAllowed ? 'downloads allowed' : 'no downloads'} · {share.accessCount} views
                        </small>
                      </div>
                      <button
                        className={u.btn}
                        style={{height: 32}}
                        disabled={!admin}
                        title={admin ? undefined : 'Administrators only'}
                        onClick={() => askRevoke(dialog.file, share)}>
                        Revoke
                      </button>
                    </div>
                  ))}
                  {!dialog.file.shares.length ? <div className={f.note}>No active links. Access is limited to the owner.</div> : null}
                </div>
                {!admin ? <div className={f.note}>Quarantine, release and link revocation are limited to administrators.</div> : null}
                <div className={u.dialogActions}>
                  {admin ? (
                    <button className={u.btn} onClick={() => askQuarantine(dialog.file, dialog.file.scan !== 'Quarantined')}>
                      {dialog.file.scan === 'Quarantined' ? 'Release from quarantine' : 'Quarantine file'}
                    </button>
                  ) : null}
                  <button className={`${u.btn} ${u.primary}`} onClick={() => setDialog(null)} autoFocus>
                    Close
                  </button>
                </div>
              </div>
            ) : null}

            {dialog.kind === 'risky' ? (
              <div>
                <h2 id="dialog-title">Review risky shares</h2>
                <p>Public links that allow downloads or stay valid for more than 30 days.</p>
                <div className={f.shareList}>
                  {riskyFiles.map(file => (
                    <div key={file.id} className={`${f.shareItem} ${f.shareRisky}`}>
                      <div>
                        <b>{file.name}</b>
                        <small>
                          {maskEmail(file.owner)} · {file.shares.filter(share => share.risky).length} risky link(s)
                        </small>
                      </div>
                      <button className={u.btn} style={{height: 32}} onClick={() => setDialog({kind: 'details', file})}>
                        Review
                      </button>
                    </div>
                  ))}
                  {!riskyFiles.length ? <div className={f.note}>No risky public links right now.</div> : null}
                </div>
                <div className={u.dialogActions}>
                  <button className={`${u.btn} ${u.primary}`} onClick={() => setDialog(null)} autoFocus>
                    Close
                  </button>
                </div>
              </div>
            ) : null}

            {dialog.kind === 'audit' ? (
              <div>
                <h2 id="dialog-title">Audit trail</h2>
                <p>Most recent administrative actions</p>
                {admin ? (
                  <ul className={f.auditList}>
                    {(data?.audit ?? []).map(entry => (
                      <li key={entry.id}>
                        <b>{entry.action}</b>
                        <small>
                          {entry.actor} · {new Date(entry.time).toLocaleString()}
                        </small>
                      </li>
                    ))}
                    {!(data?.audit ?? []).length ? <li>No actions recorded yet.</li> : null}
                  </ul>
                ) : (
                  <div className={f.note}>The audit trail is visible to administrators only.</div>
                )}
                <div className={u.dialogActions}>
                  <button className={`${u.btn} ${u.primary}`} onClick={() => setDialog(null)} autoFocus>
                    Close
                  </button>
                </div>
              </div>
            ) : null}

            {dialog.kind === 'policy' && policy ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  const changes: Partial<Policy> = {};
                  const scope = String(form.get('linkScope')) as Policy['linkScope'];
                  const days = Number(form.get('linkExpiryDays'));
                  const downloads = String(form.get('downloads')) as Policy['downloads'];
                  const publicLinks = form.get('allowPublicLinks') === 'on';
                  if (scope !== policy.linkScope) changes.linkScope = scope;
                  if (days !== policy.linkExpiryDays) changes.linkExpiryDays = days;
                  if (downloads !== policy.downloads) changes.downloads = downloads;
                  if (publicLinks !== policy.allowPublicLinks) changes.allowPublicLinks = publicLinks;
                  if (!Object.keys(changes).length) {
                    setFormError('Change at least one setting.');
                    return;
                  }
                  requestChange(changes, 'Change sharing policy');
                }}>
                <h2 id="dialog-title">Edit sharing policy</h2>
                <p>Changes are reviewed before they apply.</p>
                <label>
                  Default link scope
                  <select className={u.field} name="linkScope" defaultValue={policy.linkScope}>
                    <option value="internal">Internal only</option>
                    <option value="team">Team only</option>
                    <option value="public">Public</option>
                  </select>
                </label>
                <label>
                  Link expiration
                  <select className={u.field} name="linkExpiryDays" defaultValue={policy.linkExpiryDays}>
                    {[7, 14, 30, 60, 90].map(days => (
                      <option key={days} value={days}>
                        {days} days
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Downloads
                  <select className={u.field} name="downloads" defaultValue={policy.downloads}>
                    <option value="restricted">Restricted</option>
                    <option value="allowed">Allowed</option>
                  </select>
                </label>
                <label style={{display: 'flex', gap: 8, alignItems: 'center'}}>
                  <input type="checkbox" name="allowPublicLinks" defaultChecked={policy.allowPublicLinks} /> Allow public links
                </label>
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}>
                  <button type="button" className={u.btn} onClick={() => setDialog(null)}>
                    Cancel
                  </button>
                  <button type="submit" className={`${u.btn} ${u.primary}`}>
                    Review change
                  </button>
                </div>
              </form>
            ) : null}

            {dialog.kind === 'review' ? (
              <form
                onSubmit={event => {
                  event.preventDefault();
                  void submitReview(dialog.changes, String(new FormData(event.currentTarget).get('note') || '').trim());
                }}>
                <h2 id="dialog-title">{dialog.title}</h2>
                <p>Review this change. Another administrator must approve it before it takes effect, and it is recorded in the audit trail.</p>
                <ul className={f.changeList}>
                  {Object.entries(dialog.changes).map(([key, value]) => (
                    <li key={key}>{describeChange(key, value)}</li>
                  ))}
                </ul>
                <label>
                  Reason for the change
                  <textarea className={`${u.field} ${f.textarea}`} name="note" required maxLength={2000} autoFocus />
                </label>
                {formError ? <div className={u.error} role="alert">{formError}</div> : null}
                <div className={u.dialogActions}>
                  <button type="button" className={u.btn} onClick={() => setDialog(null)} disabled={busy}>
                    Cancel
                  </button>
                  <button type="submit" className={`${u.btn} ${u.primary}`} disabled={busy}>
                    {busy ? 'Submitting…' : 'Submit for review'}
                  </button>
                </div>
              </form>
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
                        setDialog(null);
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
