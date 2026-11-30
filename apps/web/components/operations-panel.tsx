'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import {sessionStore} from '@/lib/auth';
import {authSessionStore} from '@/lib/auth-client';
import s from './operations-panel.module.css';

type Item = {
  id: string;
  kind: string;
  owner_id: string;
  owner_name: string;
  status: string;
  payload: Record<string, any>;
  created_at: string;
};
type Summary = {
  admin: boolean;
  user: {id: string; name: string; role: string};
  records: Item[];
  policies: {
    maintenance: boolean;
    uploadsEnabled: boolean;
    sharingEnabled: boolean;
    retentionDays: number;
  };
  audit: any[];
};
const modules = [
  'Accounts',
  'Cases',
  'Reviews',
  'Policies',
  'Sessions',
  'Invitations',
  'Integrations',
  'Incidents',
  'Handoff',
  'Messages',
  'Plans',
  'Files',
  'Audit',
  'Reports',
  'Profile',
  'Knowledge Base',
];
const staffModules = [
  'Accounts',
  'Cases',
  'Reviews',
  'Incidents',
  'Handoff',
  'Messages',
  'Plans',
  'Reports',
  'Profile',
  'Knowledge Base',
];
// The API says which department permission is missing; turn that into something a person can act on.
const friendlyError = (message: string) => {
  const match = /The (\w+) department permission is required/i.exec(message);
  return match
    ? `Your account does not have the ${match[1]} department permission yet. Ask an administrator to grant it under Users & Teams → Department access.`
    : message;
};
const isPermissionError = (reason: unknown) => reason instanceof Error && /department permission is required/i.test(reason.message);
const REVIEW_TITLES: Record<string, string> = {
  quota: 'Storage quota request',
  restore: 'Restored access request',
  security: 'Security concern',
  incident: 'Incident escalation',
};
// Reviewers identify the account by a masked reference, never the full internal ID.
const maskAccount = (id: string) => (id.length > 8 ? `${id.slice(0, 4)}••••${id.slice(-4)}` : '••••');
const initialModule = (title: string) => {
  if (
    /Verify account|storage quota|Restore access|plan & billing|security concern/i.test(
      title,
    )
  )
    return 'Accounts';
  if (title.startsWith('Case ') || /Queue|Tickets/.test(title)) return 'Cases';
  if (/Invite/.test(title)) return 'Invitations';
  if (/Profile|profile|Support Team/.test(title)) return 'Profile';
  if (/Handoff|handoff/.test(title)) return 'Handoff';
  if (/Communications|Message/.test(title)) return 'Messages';
  if (/Incident/.test(title)) return 'Incidents';
  if (/Integrations|Webhook/.test(title)) return 'Integrations';
  if (/Devices|Sessions/.test(title)) return 'Sessions';
  if (/Policies|Governance|Retention|Maintenance|Flags|Settings/.test(title))
    return 'Policies';
  if (/Files/.test(title)) return 'Files';
  if (/Audit|Notifications/.test(title)) return 'Audit';
  if (/Security Center|Approved Operations|Review/.test(title))
    return 'Reviews';
  if (/password|Knowledge/.test(title)) return 'Knowledge Base';
  if (/Reports/.test(title)) return 'Reports';
  if (/Billing/.test(title)) return 'Plans';
  return 'Accounts';
};
export async function operationsRequest(
  path: string,
  method = 'GET',
  body?: unknown,
) {
  const response = await fetch(`/api/operations/${path}`, {
    method,
    headers:
      body === undefined ? undefined : {'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  const result = await response
    .json()
    .catch(() => ({error: 'The server returned an invalid response.'}));
  if (!response.ok)
    throw new Error(result.error || 'Unable to complete the operation.');
  return result;
}
export function useOperationsSummary(refresh: number) {
  const [summary, setSummary] = useState<Summary | null>(null);
  useEffect(() => {
    let mounted = true;
    operationsRequest('summary')
      .then(value => {
        if (mounted) setSummary(value);
      })
      .catch(() => {
        if (mounted) setSummary(null);
      });
    return () => {
      mounted = false;
    };
  }, [refresh]);
  return summary;
}
const date = (value: string) => new Date(value).toLocaleString();
function download(name: string, value: unknown) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], {type: 'application/json'}),
  );
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function OperationsPanel({
  title,
  onChanged,
}: {
  title: string;
  onChanged: () => void;
}) {
  const [module, setModule] = useState(initialModule(title));
  const [summary, setSummary] = useState<Summary | null>(null);
  const [rows, setRows] = useState<any[]>([]);
  const [plans, setPlans] = useState<any[]>([]);
  const [query, setQuery] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const loadVersion = useRef(0);
  const [selected, setSelected] = useState('');
  const [action, setAction] = useState(
    /quota|Quota/.test(title)
      ? 'quota'
      : /Restore/.test(title)
      ? 'restore'
      : /security concern/i.test(title)
      ? 'security'
      : 'role',
  );
  const [role, setRole] = useState(
    /Invite Admin/.test(title) ? 'ADMIN' : 'STAFF',
  );
  const [plan, setPlan] = useState('');
  const [quota, setQuota] = useState('10');
  const [note, setNote] = useState('');
  const [reviewType, setReviewType] = useState<'security' | 'incident'>('security');
  const [heading, setHeading] = useState('');
  const [email, setEmail] = useState('');
  const [url, setUrl] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [invitation, setInvitation] = useState('');
  const [info, setInfo] = useState('');
  const [masked, setMasked] = useState(false);
  const [preview, setPreview] = useState<any>(null);
  const load = useCallback(async () => {
    const version = ++loadVersion.current;
    setLoading(true);
    setRows([]);
    setError('');
    setInfo('');
    setMasked(false);
    try {
      const result = await operationsRequest('summary');
      if (version !== loadVersion.current) return;
      setSummary(result);
      if (!result.admin)
        setAction(value => (value === 'role' ? 'quota' : value));
      if (!result.admin && module === 'Audit') {
        setModule('Reviews');
        return;
      }
      let nextRows: any[] = [];
      if (module === 'Accounts') {
        if (result.admin) {
          const [accounts, catalog] = await Promise.all([
            operationsRequest(`users?q=${encodeURIComponent(searchTerm)}`),
            operationsRequest('plans'),
          ]);
          nextRows = accounts.users;
          if (version === loadVersion.current) setPlans(catalog.plans);
        } else {
          // Staff only need to pick a customer to request an action. The full directory needs the directory
          // permission; without it, fall back to the masked customer search that every staff member can use.
          const hasDirectory = (result.departments || []).includes('directory');
          try {
            if (!hasDirectory) throw new Error('The directory department permission is required.');
            nextRows = (await operationsRequest(`users?q=${encodeURIComponent(searchTerm)}`)).users;
          } catch (reason) {
            if (!isPermissionError(reason)) throw reason;
            if (version !== loadVersion.current) return;
            setMasked(true);
            if (searchTerm.trim().length >= 3) {
              const found = await operationsRequest(`queue/customers?q=${encodeURIComponent(searchTerm.trim())}`);
              nextRows = found.customers.map((customer: {id: string; email: string; reference: string}) => ({
                id: customer.id,
                email: customer.email,
                reference: customer.reference,
                role: 'USER',
                masked: true,
              }));
            } else {
              setInfo('Search by at least 3 characters of the customer’s email. Results are masked; the full directory needs the directory department permission.');
            }
          }
        }
      } else if (module === 'Cases')
        nextRows = (
          await operationsRequest(
            `cases${
              title.startsWith('Case ')
                ? `?id=${encodeURIComponent(title.slice(5))}`
                : ''
            }`,
          )
        ).cases;
      else if (module === 'Sessions')
        nextRows = (await operationsRequest('sessions')).sessions;
      else if (module === 'Invitations')
        nextRows = (await operationsRequest('invitations')).invitations;
      else if (module === 'Plans') {
        try {
          if (!result.admin && !(result.departments || []).includes('billing')) throw new Error('The billing department permission is required.');
          nextRows = (await operationsRequest('plans')).plans;
        } catch (reason) {
          if (!isPermissionError(reason)) throw reason;
          if (version !== loadVersion.current) return;
          setInfo('Plans are managed by the billing team. You can see a customer’s plan in User Lookup. To manage plans yourself, ask an administrator for the billing department permission.');
        }
      }
      else if (module === 'Files')
        nextRows = (await operationsRequest('files')).files;
      if (version === loadVersion.current) setRows(nextRows);
    } catch (reason) {
      if (version !== loadVersion.current) return;
      setError(
        reason instanceof Error
          ? friendlyError(reason.message)
          : 'Unable to load the workspace.',
      );
    } finally {
      if (version === loadVersion.current) setLoading(false);
    }
  }, [module, searchTerm, title]);
  useEffect(() => {
    void load();
    return () => {
      loadVersion.current += 1;
    };
  }, [load]);
  const run = async (
    fn: () => Promise<unknown>,
    success = 'Changes saved.',
    confirmation?: string,
    kind: 'record' | 'other' = 'other',
  ) => {
    if (busy) return;
    if (confirmation && !window.confirm(confirmation)) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
      setNotice(success);
      if (kind === 'record') setNote('');
      await load();
      onChanged();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'Unable to complete the operation.',
      );
    } finally {
      setBusy(false);
    }
  };
  const createRecord = (kind: string, payload: unknown) =>
    run(
      () => operationsRequest('records', 'POST', {kind, payload}),
      kind === 'message_review'
        ? 'Message submitted to the supervisor review queue. It has not been sent to a customer.'
        : 'Saved to the shared workspace.',
      undefined,
      'record',
    );
  const user = rows.find(row => row.id === selected);
  const records = (kinds: string[]) =>
    summary?.records.filter(item => kinds.includes(item.kind)) || [];
  const changeCase = (id: string, status: string) =>
    run(
      () =>
        operationsRequest(`cases/${encodeURIComponent(id)}`, 'PATCH', {status}),
      'Case status updated.',
    );
  return (
    <div className={s.panel}>
      <nav className={s.tabs} aria-label="Operations modules">
        {(summary?.admin ? modules : staffModules).map(label => (
          <button
            key={label}
            aria-pressed={module === label}
            className={module === label ? s.active : ''}
            onClick={() => {
              setModule(label);
              setSelected('');
              setNotice('');
              setQuery('');
              setSearchTerm('');
            }}>
            {label}
          </button>
        ))}
      </nav>
      {error && (
        <div className={s.error} role="alert">
          {error}
          <button onClick={() => void load()}>Retry</button>
        </div>
      )}
      {notice && (
        <div className={s.notice} role="status">
          {notice}
        </div>
      )}
      {info && !error && (
        <div className={s.notice} role="note">
          {info}
        </div>
      )}
      <div className={s.toolbar}>
        <h3>{module}</h3>
        <button disabled={loading || busy} onClick={() => void load()}>
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </div>
      {module === 'Accounts' && (
        <>
          <form
            className={s.search}
            onSubmit={event => {
              event.preventDefault();
              setSelected('');
              if (query === searchTerm) void load();
              else setSearchTerm(query);
            }}>
            <label>
              Find customer or account
              <input
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder="Email, name, or account ID"
                maxLength={160}
              />
            </label>
            <button disabled={loading}>Search</button>
          </form>
          <div className={s.table}>
            <table>
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Role</th>
                  <th>Plan</th>
                  <th>Quota</th>
                  <th>Access</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.id}>
                    <td>
                      {row.email}
                      <small>{row.masked ? row.reference : row.id}</small>
                    </td>
                    <td>{row.role}</td>
                    <td>{row.masked ? '—' : row.plan_id}</td>
                    <td>{row.masked ? '—' : `${row.quotaGb} GB`}</td>
                    <td>
                      {row.masked ? (
                        '—'
                      ) : (
                        <>
                          {row.suspended ? 'Suspended' : 'Enabled'}
                          <small>
                            {row.verified ? 'Email verified' : 'Email unverified'}
                          </small>
                        </>
                      )}
                    </td>
                    <td>
                      <button
                        onClick={() => {
                          setSelected(row.id);
                          setQuota(row.masked ? '10' : String(row.quotaGb));
                          setPlan(row.plan_id || '');
                          setRole(String(row.role).toUpperCase());
                        }}>
                        Manage
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && !loading && !(masked && searchTerm.trim().length < 3) && <p>No matching accounts.</p>}
          </div>
          {user && (
            <form
              className={s.form}
              onSubmit={event => {
                event.preventDefault();
                if (summary?.admin && action !== 'security')
                  void run(
                    () =>
                      operationsRequest(
                        `users/${encodeURIComponent(selected)}`,
                        'PATCH',
                        {
                          action: action === 'restore' ? 'access' : action,
                          value:
                            action === 'role'
                              ? role
                              : action === 'plan'
                              ? plan
                              : action === 'quota'
                              ? Number(quota)
                              : action === 'restore'
                              ? true
                              : false,
                        },
                      ),
                    'Account updated. Role changes and access suspension revoke existing sessions.',
                    'Apply this account change? Role changes and suspension end active sessions. Verify the selected account before continuing.',
                  );
                else
                  void createRecord('review', {
                    action: action === 'role' ? 'security' : action,
                    userId: selected,
                    quotaGb: Number(quota),
                    note,
                    identityVerified: verified,
                  });
              }}>
              <h4>
                {summary?.admin
                  ? 'Manage account'
                  : 'Request supervisor action'}{' '}
                · {user.email}
              </h4>
              <label>
                Action
                <select
                  value={action}
                  onChange={event => setAction(event.target.value)}>
                  {summary?.admin && (
                    <>
                      <option value="role">Change role</option>
                      <option value="plan">Assign plan entitlement</option>
                      <option value="access">
                        Suspend access and revoke sessions
                      </option>
                    </>
                  )}
                  <option value="quota">
                    {summary?.admin
                      ? 'Set storage quota'
                      : 'Request storage quota'}
                  </option>
                  <option value="restore">
                    {summary?.admin
                      ? 'Restore account access'
                      : 'Request restored access'}
                  </option>
                  <option value="security">Escalate security concern</option>
                </select>
              </label>
              {action === 'role' && summary?.admin && (
                <label>
                  Role
                  <select
                    value={role}
                    onChange={event => setRole(event.target.value)}>
                    <option>USER</option>
                    <option>STAFF</option>
                    <option>ADMIN</option>
                  </select>
                </label>
              )}
              {action === 'plan' && (
                <label>
                  Plan
                  <select
                    value={plan}
                    onChange={event => setPlan(event.target.value)}>
                    {plans.map(item => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                  </select>
                  <small>
                    Changes account entitlement; does not charge, refund, or
                    update a payment subscription.
                  </small>
                </label>
              )}
              {action === 'quota' && (
                <label>
                  Storage quota (GB)
                  <input
                    type="number"
                    min="0.1"
                    max="100000"
                    step="0.1"
                    value={quota}
                    onChange={event => setQuota(event.target.value)}
                    required
                  />
                </label>
              )}
              {(!summary?.admin || action === 'security') && (
                <>
                  <label>
                    Reason / verification notes
                    <textarea
                      value={note}
                      onChange={event => setNote(event.target.value)}
                      maxLength={2000}
                      required
                    />
                  </label>
                  {action === 'restore' && (
                    <label className={s.check}>
                      <input
                        type="checkbox"
                        checked={verified}
                        onChange={event => setVerified(event.target.checked)}
                        required
                      />
                      I completed the approved identity verification process.
                    </label>
                  )}
                </>
              )}
              {action === 'access' && (
                <p>
                  Suspension blocks authenticated access and ends all current
                  sessions. You cannot change your own account or
                  database/super-admin roles here.
                </p>
              )}
              <button className={s.primary} disabled={busy}>
                {summary?.admin && action !== 'security'
                  ? 'Apply account change'
                  : 'Submit for supervisor review'}
              </button>
            </form>
          )}
        </>
      )}
      {module === 'Cases' && (
        <div className={s.table}>
          <table>
            <thead>
              <tr>
                <th>Case / customer</th>
                <th>Issue</th>
                <th>Status</th>
                <th>Update</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.id}>
                  <td>
                    {row.no !== undefined ? `ISC-${Number(row.no) + 1000}` : String(row.id).slice(0, 8)}
                    <small>{row.customer}</small>
                  </td>
                  <td>
                    {row.subject}
                    <details>
                      <summary>Read case</summary>
                      <p>{row.message}</p>
                    </details>
                  </td>
                  <td>{row.status}</td>
                  <td>
                    <label className={s.hidden}>Status for {row.id}</label>
                    <select
                      aria-label={`Status for ${row.id}`}
                      value={String(row.status).toUpperCase()}
                      disabled={busy}
                      onChange={event =>
                        void changeCase(row.id, event.target.value)
                      }>
                      {[
                        'OPEN',
                        'IN_PROGRESS',
                        'PENDING',
                        'INVESTIGATING',
                        'WAITING_ON_CUSTOMER',
                        'IDENTITY_CHECK',
                        'RESOLVED',
                        'CLOSED',
                      ].map(status => (
                        <option key={status}>{status}</option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && !loading && <p>No cases found.</p>}
        </div>
      )}
      {module === 'Policies' && summary?.admin && (
        <form
          className={s.form}
          onSubmit={event => {
            event.preventDefault();
            void run(
              () => operationsRequest('policies', 'PUT', summary.policies),
              'Policies saved. Customer write controls now use these settings.',
              'Save these security and service policies? These switches affect customer uploads, sharing, and other changes immediately.',
            );
          }}>
          <label className={s.check}>
            <input
              type="checkbox"
              checked={summary.policies.maintenance}
              onChange={event =>
                setSummary({
                  ...summary,
                  policies: {
                    ...summary.policies,
                    maintenance: event.target.checked,
                  },
                })
              }
            />
            Maintenance: pause customer changes (sign-in and operational tools
            stay available)
          </label>
          <label className={s.check}>
            <input
              type="checkbox"
              checked={summary.policies.uploadsEnabled}
              onChange={event =>
                setSummary({
                  ...summary,
                  policies: {
                    ...summary.policies,
                    uploadsEnabled: event.target.checked,
                  },
                })
              }
            />
            Allow new file uploads
          </label>
          <label className={s.check}>
            <input
              type="checkbox"
              checked={summary.policies.sharingEnabled}
              onChange={event =>
                setSummary({
                  ...summary,
                  policies: {
                    ...summary.policies,
                    sharingEnabled: event.target.checked,
                  },
                })
              }
            />
            Allow new shared links (existing links stay active)
          </label>
          <label>
            Retention review age (days)
            <input
              type="number"
              min="1"
              max="3650"
              value={summary.policies.retentionDays}
              onChange={event =>
                setSummary({
                  ...summary,
                  policies: {
                    ...summary.policies,
                    retentionDays: Number(event.target.value),
                  },
                })
              }
              required
            />
            <small>
              Defines the review threshold. Files are never automatically
              deleted by this control.
            </small>
          </label>
          <div className={s.actions}>
            <button className={s.primary} disabled={busy}>
              Save policies
            </button>
            <button
              type="button"
              onClick={() =>
                void run(
                  async () =>
                    setPreview(await operationsRequest('retention-preview')),
                  'Retention preview generated. No files were deleted.',
                )
              }>
              Preview retention review
            </button>
          </div>
          {preview && (
            <p>
              {preview.count} active files are older than {preview.days} days (
              {Number(preview.bytes).toLocaleString()} bytes). Automated
              deletion is off.
            </p>
          )}
        </form>
      )}
      {module === 'Sessions' && (
        <div className={s.table}>
          <table>
            <thead>
              <tr>
                <th>Account</th>
                <th>Last seen</th>
                <th>Expires</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(row => (
                <tr key={row.id}>
                  <td>{row.account}</td>
                  <td>
                    {row.last_used_at ? date(row.last_used_at) : 'Not recorded'}
                  </td>
                  <td>{date(row.expires_at)}</td>
                  <td>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void run(
                          () =>
                            operationsRequest(
                              `sessions/${encodeURIComponent(row.id)}`,
                              'DELETE',
                            ),
                          'Session revoked.',
                          'Revoke this active session? The account will need to sign in again.',
                        )
                      }>
                      Revoke session
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && !loading && <p>No active sessions.</p>}
        </div>
      )}
      {module === 'Invitations' && summary?.admin && (
        <>
          <form
            className={s.form}
            onSubmit={event => {
              event.preventDefault();
              void run(async () => {
                const result = await operationsRequest('invitations', 'POST', {
                  email,
                  role: role === 'ADMIN' ? 'ADMIN' : 'STAFF',
                });
                setInvitation(
                  `${window.location.origin}/operations-invite?token=${result.token}`,
                );
              }, 'Invitation created. Share the private link with the intended recipient. It expires in 24 hours.');
            }}>
            <label>
              Recipient email
              <input
                type="email"
                value={email}
                onChange={event => setEmail(event.target.value)}
                maxLength={254}
                required
              />
            </label>
            <label>
              Access role
              <select
                value={role === 'ADMIN' ? 'ADMIN' : 'STAFF'}
                onChange={event => setRole(event.target.value)}>
                <option>STAFF</option>
                <option>ADMIN</option>
              </select>
            </label>
            <p>
              The recipient must sign in to an account with this verified email
              and accept the invitation. This does not grant database or
              super-admin access.
            </p>
            <button className={s.primary} disabled={busy}>
              Create invitation link
            </button>
            {invitation && (
              <label>
                Private invitation link
                <input
                  readOnly
                  value={invitation}
                  onFocus={event => event.target.select()}
                />
                <button
                  type="button"
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(invitation)
                      .then(() => setNotice('Invitation link copied.'))
                      .catch(() =>
                        setError('Select and copy the link manually.'),
                      )
                  }>
                  Copy link
                </button>
              </label>
            )}
          </form>
          <div className={s.table}>
            <table>
              <thead>
                <tr>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Expires</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.id}>
                    <td>{row.email}</td>
                    <td>{row.role}</td>
                    <td>{date(row.expires_at)}</td>
                    <td>
                      {row.accepted_at
                        ? 'Accepted'
                        : new Date(row.expires_at).getTime() < Date.now()
                        ? 'Expired'
                        : 'Awaiting acceptance'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {module === 'Reviews' && (
        <>
          <p>
            Quota and access requests take effect only after another
            administrator approves them. Message approval records sign-off; it
            does not send customer email.
          </p>
          <div className={s.recordList}>
            {records(['review', 'message_review']).map(record => (
              <article key={record.id}>
                <h4>
                  {record.kind === 'message_review'
                    ? record.payload.subject
                    : REVIEW_TITLES[record.payload.action] || `${record.payload.action} request`}
                </h4>
                <p>{record.payload.message || record.payload.note}</p>
                {record.payload.userId && (
                  <p>
                    Account: {maskAccount(record.payload.userId)}
                    {record.payload.quotaGb
                      ? ` · Requested quota: ${record.payload.quotaGb} GB`
                      : ''}
                  </p>
                )}
                <small>
                  {record.owner_name} · {date(record.created_at)} ·{' '}
                  {record.status}
                </small>
                {summary?.admin && record.status === 'PENDING' && (
                  <div className={s.actions}>
                    {['APPROVED', 'REJECTED'].map(decision => (
                      <button
                        key={decision}
                        disabled={busy || record.owner_id === summary.user.id}
                        onClick={() =>
                          void run(
                            () =>
                              operationsRequest(
                                `records/${record.id}/decision`,
                                'POST',
                                {decision},
                              ),
                            'Review decision saved.',
                            decision === 'APPROVED'
                              ? 'Approve this request? Approved quota and access changes take effect immediately.'
                              : 'Reject this review request?',
                          )
                        }>
                        {decision === 'APPROVED' ? 'Approve' : 'Reject'}
                      </button>
                    ))}
                    {record.owner_id === summary.user.id && (
                      <small>
                        A different administrator must review this request.
                      </small>
                    )}
                  </div>
                )}
              </article>
            ))}
            {!records(['review', 'message_review']).length && (
              <p>No review requests.</p>
            )}
          </div>
          <form
            className={s.form}
            onSubmit={event => {
              event.preventDefault();
              void createRecord('review', {action: reviewType, note});
            }}>
            <h4>Request a review</h4>
            <p>
              Storage quota and restored-access requests are started from the
              Accounts tab, where you pick the customer. Use this form for
              anything else that needs a second pair of eyes.
            </p>
            <label>
              Request type
              <select
                value={reviewType}
                onChange={event => setReviewType(event.target.value as 'security' | 'incident')}>
                <option value="security">Security concern</option>
                <option value="incident">Incident escalation</option>
              </select>
            </label>
            <label>
              What needs review?
              <textarea
                value={note}
                onChange={event => setNote(event.target.value)}
                maxLength={2000}
                required
              />
            </label>
            <button disabled={busy}>Submit request</button>
          </form>
        </>
      )}
      {module === 'Handoff' && (
        <>
          <form
            className={s.form}
            onSubmit={event => {
              event.preventDefault();
              void createRecord('handoff', {title: heading, note});
            }}>
            <label>
              Handoff title
              <input
                value={heading}
                maxLength={120}
                onChange={event => setHeading(event.target.value)}
                required
              />
            </label>
            <label>
              Follow-up, owner, and next action
              <textarea
                value={note}
                maxLength={2000}
                onChange={event => setNote(event.target.value)}
                required
              />
            </label>
            <button className={s.primary} disabled={busy}>
              Publish shift note
            </button>
          </form>
          <RecordList records={records(['handoff'])} />
        </>
      )}
      {module === 'Messages' && (
        <>
          <form
            className={s.form}
            onSubmit={event => {
              event.preventDefault();
              void createRecord('message_review', {subject, message});
            }}>
            <label>
              Subject
              <input
                value={subject}
                maxLength={160}
                onChange={event => setSubject(event.target.value)}
                required
              />
            </label>
            <label>
              Message
              <textarea
                value={message}
                maxLength={500}
                onChange={event => setMessage(event.target.value)}
                required
              />
            </label>
            <div className={s.actions}>
              <button className={s.primary} disabled={busy}>
                Send for supervisor review
              </button>
              <button
                type="button"
                disabled={busy || !subject.trim() || !message.trim()}
                onClick={() => void createRecord('draft', {subject, message})}>
                Save server draft
              </button>
            </div>
            <p>
              Review requests go to the shared approval queue. Customer email
              delivery requires a separate send action.
            </p>
          </form>
          <RecordList records={records(['draft', 'message_review'])} />
        </>
      )}
      {module === 'Incidents' && (
        <>
          <form
            className={s.form}
            onSubmit={event => {
              event.preventDefault();
              void createRecord(
                summary?.admin ? 'incident' : 'review',
                summary?.admin
                  ? {title: heading, note}
                  : {action: 'incident', note: `${heading}: ${note}`},
              );
            }}>
            <label>
              Incident title
              <input
                value={heading}
                maxLength={120}
                onChange={event => setHeading(event.target.value)}
                required
              />
            </label>
            <label>
              Service details
              <textarea
                value={note}
                maxLength={1800}
                onChange={event => setNote(event.target.value)}
                required
              />
            </label>
            <button className={s.primary} disabled={busy}>
              {summary?.admin
                ? 'Publish incident'
                : 'Submit incident update for review'}
            </button>
          </form>
          <div className={s.recordList}>
            {records(['incident']).map(record => (
              <article key={record.id}>
                <h4>{record.payload.title}</h4>
                <p>{record.payload.note}</p>
                <small>
                  {record.owner_name} · {date(record.created_at)} ·{' '}
                  {record.status}
                </small>
                {summary?.admin && record.status === 'ACTIVE' && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      void run(
                        () =>
                          operationsRequest(
                            `records/${record.id}/decision`,
                            'POST',
                            {decision: 'RESOLVED'},
                          ),
                        'Incident resolved.',
                      )
                    }>
                    Mark resolved
                  </button>
                )}
              </article>
            ))}
            {!records(['incident']).length && <p>No incidents recorded.</p>}
          </div>
        </>
      )}
      {module === 'Integrations' && summary?.admin && (
        <>
          <form
            className={s.form}
            onSubmit={event => {
              event.preventDefault();
              void createRecord('webhook', {name: heading, url});
            }}>
            <label>
              Integration name
              <input
                value={heading}
                maxLength={120}
                onChange={event => setHeading(event.target.value)}
                required
              />
            </label>
            <label>
              HTTPS endpoint
              <input
                type="url"
                value={url}
                onChange={event => setUrl(event.target.value)}
                required
              />
            </label>
            <p>
              Endpoint registry only. Registering an endpoint does not start
              outbound event delivery.
            </p>
            <button disabled={busy}>Register endpoint</button>
          </form>
          <div className={s.recordList}>
            {records(['webhook']).map(record => (
              <article key={record.id}>
                <h4>{record.payload.name}</h4>
                <p>{record.payload.url}</p>
                <button
                  disabled={busy}
                  onClick={() =>
                    void run(
                      () =>
                        operationsRequest(`webhooks/${record.id}`, 'DELETE'),
                      'Endpoint removed.',
                    )
                  }>
                  Remove endpoint
                </button>
              </article>
            ))}
          </div>
        </>
      )}
      {module === 'Audit' && (
        <div className={s.table}>
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Target</th>
              </tr>
            </thead>
            <tbody>
              {summary?.audit.map(row => (
                <tr key={row.id}>
                  <td>{date(row.time)}</td>
                  <td>{row.actor}</td>
                  <td>{row.action}</td>
                  <td>{row.target}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!summary?.audit.length && (
            <p>No operational audit entries available for this role.</p>
          )}
        </div>
      )}
      {module === 'Plans' && (
        <>
          <p>
            Current account entitlement catalog. Assign a plan from Accounts.
            Payment charges and refunds remain in the payment provider.
          </p>
          <div className={s.recordList}>
            {rows.map(row => (
              <article key={row.id}>
                <h4>{row.name}</h4>
                <p>
                  {row.id} · {row.tier}
                </p>
              </article>
            ))}
          </div>
          <button onClick={() => setModule('Accounts')}>
            Manage account plans
          </button>
        </>
      )}
      {module === 'Files' && (
        <>
          <p>
            Organization file inventory. Use Policies to control new sharing and
            uploads.
          </p>
          <div className={s.table}>
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Folder</th>
                  <th>Size</th>
                  <th>Status</th>
                  <th>Shared</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr key={row.id}>
                    <td>{row.name}</td>
                    <td>{row.folder}</td>
                    <td>{Number(row.sizeBytes).toLocaleString()} bytes</td>
                    <td>{row.status}</td>
                    <td>{row.shared ? 'Yes' : 'No'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && !loading && <p>No files recorded.</p>}
          </div>
          <button onClick={() => setModule('Policies')}>
            Manage sharing policies
          </button>
        </>
      )}
      {module === 'Reports' && (
        <>
          <p>
            Export the current masked case list and review/handoff records
            available to your role.
          </p>
          <button
            disabled={busy || !summary}
            onClick={() =>
              void run(
                async () =>
                  download(
                    `isavecloud-operations-${new Date()
                      .toISOString()
                      .slice(0, 10)}.json`,
                    {
                      generatedAt: new Date().toISOString(),
                      cases: (await operationsRequest('cases')).cases,
                      records: summary?.records,
                      audit: summary?.audit,
                    },
                  ),
                'Report downloaded.',
              )
            }>
            Download operations report
          </button>
        </>
      )}
      {module === 'Profile' && (
        <>
          <p>
            {summary?.user.name} · {summary?.user.role}
          </p>
          <div className={s.actions}>
            {String(summary?.user.role || '').toUpperCase() === 'STAFF' ? null : <a href="/admin/settings">Open account settings</a>}
            <button
              onClick={() =>
                void run(async () => {
                      await operationsRequest('logout', 'POST', {});
                      await fetch('/api/auth/logout', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'});
                      authSessionStore.clear();
                  sessionStore.clear();
                  window.location.assign('/login');
                }, 'Signed out.')
              }>
              Sign out
            </button>
          </div>
        </>
      )}
      {module === 'Knowledge Base' && (
        <div className={s.recordList}>
          <article>
            <h4>Password recovery</h4>
            <p>
              Customers enter their own account email and complete the recovery
              link. Staff never collect passwords or reset tokens.
            </p>
            <a href="/forgot-password" target="_blank" rel="noreferrer">
              Open password recovery
            </a>
          </article>
          <article>
            <h4>Account, quota, and recovery requests</h4>
            <p>
              Search Accounts, select the customer, and submit the action for
              supervisor review. Restore requests require completed identity
              verification. Review progress in Reviews.
            </p>
            <button onClick={() => setModule('Accounts')}>
              Find customer account
            </button>
          </article>
          <article>
            <h4>Customer messages and shift notes</h4>
            <p>
              Save message drafts or send them to the supervisor review queue.
              Publish follow-up notes in Handoff so the next shift can see the
              owner and next action.
            </p>
            <button onClick={() => setModule('Handoff')}>
              Open shared handoff
            </button>
          </article>
        </div>
      )}
    </div>
  );
}
function RecordList({records}: {records: Item[]}) {
  return (
    <div className={s.recordList}>
      {records.map(record => (
        <article key={record.id}>
          <h4>
            {record.payload.title || record.payload.subject || record.kind}
          </h4>
          <p>{record.payload.note || record.payload.message}</p>
          <small>
            {record.owner_name} · {date(record.created_at)} · {record.status}
          </small>
        </article>
      ))}
      {!records.length && <p>No records yet.</p>}
    </div>
  );
}
