'use client';

import Link from 'next/link';
import {BarChart3, ChevronRight, Info} from 'lucide-react';
import AdminShell from '@/components/admin/admin-shell';
import u from '../users/users.module.css';

/**
 * System Analytics is listed in the administration menu, but nothing collects platform-wide analytics yet, so this page shows NO numbers:
 * an empty, honest page is better than a chart of invented figures. Each area links to the existing admin page that covers it today.
 * Replace the cards with real reports when an analytics source exists.
 */
const AREAS: ReadonlyArray<{title: string; text: string; href: string; link: string}> = [
  {title: 'Platform performance', text: 'Service health, response times and error rates across the API, MDM service and workers.', href: '/admin/dashboard', link: 'Open Overview'},
  {title: 'Usage and storage', text: 'How much storage and how many devices each plan is using.', href: '/admin/storage', link: 'Open Storage & Plans'},
  {title: 'Financial reports', text: 'Revenue, subscriptions and payment status.', href: '/admin/billing', link: 'Open Billing'},
  {title: 'Security trends', text: 'Sign-in risk, suspicious activity and device-recovery cases over time.', href: '/admin/security', link: 'Open Security Center'},
  {title: 'Operational reporting', text: 'Who did what, and when, across the administration workspace.', href: '/admin/audit', link: 'Open Audit Logs'},
];

export default function AdminAnalyticsPage() {
  return (
    <AdminShell active="analytics" adminName="Administrator" adminRole="Admin">
      <div className={u.page}>
        <div className={u.heading}>
          <div>
            <h1>System Analytics</h1>
            <p>Platform performance, usage analytics, financial reports, security trends and operational reporting.</p>
          </div>
        </div>

        <div className={u.card} role="status" style={{display: 'flex', gap: 12, alignItems: 'flex-start', padding: 16, marginBottom: 14}}>
          <Info aria-hidden="true" size={20} style={{color: 'var(--blue)', flexShrink: 0, marginTop: 2}} />
          <div>
            <strong>Not available yet</strong>
            <p style={{margin: '4px 0 0', color: 'var(--muted)', fontSize: 14}}>
              No analytics service collects these figures yet, so this page shows no numbers rather than invented ones. Until it does, each area below links to the
              existing page that covers it.
            </p>
          </div>
        </div>

        <ul style={{listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))'}}>
          {AREAS.map(area => (
            <li key={area.title} className={u.card} style={{padding: 16, display: 'flex', flexDirection: 'column', gap: 8}}>
              <span style={{display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700}}>
                <BarChart3 aria-hidden="true" size={18} style={{color: 'var(--blue)'}} />
                {area.title}
              </span>
              <span style={{color: 'var(--muted)', fontSize: 14, flex: 1}}>{area.text}</span>
              <Link href={area.href} className={u.link} style={{display: 'inline-flex', alignItems: 'center', gap: 4}}>
                {area.link} <ChevronRight aria-hidden="true" size={16} />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </AdminShell>
  );
}
