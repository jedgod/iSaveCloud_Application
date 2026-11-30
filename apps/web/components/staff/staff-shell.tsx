'use client';

import {useEffect, useRef, useState, type ReactNode} from 'react';
import OperationsMenus from '@/components/operations-menus';
import Link from 'next/link';
import {
  BookOpen,
  ChartNoAxesColumn,
  ClipboardList,
  CloudUpload,
  Database,
  Home,
  List,
  Mail,
  Menu,
  Search,
  Bell,
  TriangleAlert,
  Users,
  ChevronDown,
  Check,
  CircleHelp,
  LogOut,
  Scale,
  ShieldCheck,
  UserRound,
} from 'lucide-react';
import {authSessionStore} from '@/lib/auth-client';
import {sessionStore} from '@/lib/auth';
import {liveRequest} from '@/lib/live-api-client';
import {initials} from '@/components/admin/admin-shell';
import a from '../admin/admin-shell.module.css';
import s from './staff-shell.module.css';

// Pages that exist have their own route; the rest open the matching section of the overview.
const navigation = [
  {
    key: 'overview',
    label: 'Staff Overview',
    icon: Home,
    href: '/staff/dashboard',
  },
  {key: 'queue', label: 'Customer Queue', icon: List, href: '/staff/queue'},
  {key: 'lookup', label: 'User Lookup', icon: Search, href: '/staff/lookup'},
  {key: 'ownership', label: 'Ownership Reviews', icon: ShieldCheck, href: '/staff/ownership-reviews'},
  {key: 'disputes', label: 'Device Disputes', icon: Scale, href: '/staff/device-disputes'},
  {
    key: 'storage',
    label: 'Storage Assistance',
    icon: Database,
    href: '/staff/storage',
  },
  {
    key: 'sharing',
    label: 'Sharing & Recovery',
    icon: Users,
    href: '/staff/sharing',
  },
  {
    key: 'incidents',
    label: 'Incident Monitor',
    icon: TriangleAlert,
    href: '/staff/incidents',
  },
  {
    key: 'communications',
    label: 'Customer Communications',
    icon: Mail,
    href: '/staff/communications',
  },
  {
    key: 'knowledge',
    label: 'Knowledge Base',
    icon: BookOpen,
    href: '/staff/knowledge',
  },
  {
    key: 'reports',
    label: 'Reports',
    icon: ChartNoAxesColumn,
    href: '/staff/reports',
  },
  {
    key: 'handoff',
    label: 'Shift Handoff',
    icon: ClipboardList,
    href: '/staff/handoff',
  },
] as const;

const STATUS: Record<string, [string, string]> = {AVAILABLE: ['Available', '#12ad6a'], BUSY: ['Busy', '#e03c43'], AWAY: ['Away', '#f3a500']};

export type StaffNavKey = (typeof navigation)[number]['key'];

export default function StaffShell({
  active,
  name: fallbackName,
  role,
  alerts = 0,
  search,
  onSearch,
  onBell,
  children,
}: {
  active: StaffNavKey;
  name: string;
  role: string;
  alerts?: number;
  search?: string;
  onSearch?: (value: string) => void;
  onBell?: () => void;
  children: ReactNode;
}) {
  const [menu, setMenu] = useState(false);
  const [open, setOpen] = useState(false);
  const [me, setMe] = useState<{name?: string; status: string; team: string | null; handoffPending: boolean} | null>(null);
  const [note, setNote] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    fetch('/api/operations/staff-me', {cache: 'no-store'})
      .then(response => (response.ok ? response.json() : null))
      .then(value => value && setMe(value))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    const close = (event: MouseEvent) => box.current && !box.current.contains(event.target as Node) && setOpen(false);
    const key = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', key);
    };
  }, []);
  async function setStatus(status: string) {
    const before = me;
    setMe(me ? {...me, status} : me);
    try {
      const response = await fetch('/api/operations/staff-me', {method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({status})});
      if (!response.ok) throw new Error('failed');
      setNote(`You are now ${STATUS[status][0].toLowerCase()}.`);
    } catch {
      setMe(before);
      setNote('Could not change availability. Try again.');
    }
  }
  async function signOut() {
    try {
      await liveRequest('/auth/logout', {method: 'POST', body: '{}'});
    } catch {
      // clear locally regardless
    } finally {
      authSessionStore.clear();
      sessionStore.clear();
      window.location.assign('/login?signedOut=1');
    }
  }
  // The signed-in person's own name (pages pass a generic fallback while this loads).
  const name = me?.name || fallbackName;
  const status = STATUS[me?.status ?? 'AVAILABLE'] ?? STATUS.AVAILABLE;
  return (
    <div className={`${a.shell} ${s.shell}`}>
      <aside
        className={`${a.sidebar} ${menu ? a.open : ''}`}
        aria-label="Staff navigation">
        <Link className={`${a.logo} ${s.logo}`} href="/staff/dashboard">
          <CloudUpload size={30} />
          <span>
            iSaveCloud
            <small>Staff Center</small>
          </span>
        </Link>
        <nav className={a.nav}>
          {navigation.map(item => {
            const Icon = item.icon;
            return (
              <Link
                key={item.key}
                href={item.href}
                title={item.label}
                className={`${a.navItem} ${s.navItem}`}
                aria-current={item.key === active ? 'page' : undefined}
                onClick={() => setMenu(false)}>
                <Icon size={19} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
        <div className={s.profileWrap} ref={box}>
          {open ? (
            <div className={s.profileMenu} role="menu" aria-label="Staff menu">
              <div className={s.menuHead}>
                <span className={a.avatar}>{initials(name)}</span>
                <span>
                  <b>{name}</b>
                  <small>{role}{me?.team ? ` · ${me.team}` : ''}</small>
                </span>
              </div>
              <Link role="menuitem" href="/settings/profile" onClick={() => setOpen(false)}><UserRound size={16} /> My Profile</Link>
              <Link role="menuitem" href="/staff/queue?tab=mine" onClick={() => setOpen(false)}><List size={16} /> My Queue</Link>
              <div className={s.avail} role="group" aria-label="Availability">
                <span>Availability</span>
                {Object.entries(STATUS).map(([key, [label, color]]) => (
                  <button key={key} role="menuitemradio" aria-checked={(me?.status ?? 'AVAILABLE') === key} onClick={() => void setStatus(key)}>
                    <i style={{background: color}} /> {label}
                    {(me?.status ?? 'AVAILABLE') === key ? <Check size={14} /> : null}
                  </button>
                ))}
              </div>
              <Link role="menuitem" href="/staff/handoff" onClick={() => setOpen(false)}><ClipboardList size={16} /> Shift Handoff{me?.handoffPending ? <em>Pending</em> : null}</Link>
              <Link role="menuitem" href="/settings?tab=Notifications" onClick={() => setOpen(false)}><Bell size={16} /> Notification Preferences</Link>
              <Link role="menuitem" href="/settings?tab=Security" onClick={() => setOpen(false)}><ShieldCheck size={16} /> Security &amp; MFA</Link>
              <Link role="menuitem" href="/support" onClick={() => setOpen(false)}><CircleHelp size={16} /> Help &amp; Support</Link>
              <button role="menuitem" className={s.signOut} onClick={() => void signOut()}><LogOut size={16} /> Sign Out</button>
              {note ? <div className={s.menuNote} role="status">{note}</div> : null}
            </div>
          ) : null}
          <button className={s.profileBtn} aria-haspopup="menu" aria-expanded={open} title={`${name} · ${status[0]}`} onClick={() => { setNote(''); setOpen(!open); }}>
            <span className={s.avatarDot}>
              <span className={a.avatar}>{initials(name)}</span>
              <i style={{background: status[1]}} />
            </span>
            <span className={s.profileText}>
              <b>{name}</b>
              <small>{role}</small>
              <small><i style={{background: status[1]}} /> {status[0]}{me?.team ? ` · ${me.team}` : ''}</small>
            </span>
            <ChevronDown size={16} style={{transform: 'rotate(180deg)'}} />
          </button>
        </div>
      </aside>
      {menu ? (
        <div
          className={`${a.scrim} ${a.show}`}
          onClick={() => setMenu(false)}
        />
      ) : null}
      <div className={a.main}>
        <header className={a.topbar}>
          <button
            className={a.menuButton}
            aria-label="Toggle navigation"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}>
            <Menu size={20} />
          </button>
          <label className={a.search}>
            <Search size={17} />
            <input
              aria-label="Search cases, users, knowledge base"
              placeholder="Search cases, users, knowledge base…"
              value={search ?? ''}
              onChange={event => onSearch?.(event.target.value)}
              readOnly={!onSearch}
            />
            <kbd>⌘ K</kbd>
          </label>
          <OperationsMenus mode="staff" name={name} role={role} />
        </header>
        <main className={a.content}>{children}</main>
      </div>
    </div>
  );
}
