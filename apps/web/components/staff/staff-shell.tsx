'use client';

import {useEffect, useState, type ReactNode} from 'react';
import OperationsMenus from '@/components/operations-menus';
import Link from 'next/link';
import {
  BookOpen,
  ChartNoAxesColumn,
  ClipboardCheck,
  ClipboardList,
  CloudUpload,
  Database,
  Globe,
  Home,
  List,
  Mail,
  Menu,
  PanelLeft,
  PanelRight,
  Pin,
  PinOff,
  Search,
  Bell,
  TriangleAlert,
  Users,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Check,
  CircleHelp,
  LogOut,
  Scale,
  ShieldCheck,
  UserRound,
  UsersRound,
} from 'lucide-react';
import {initials} from '@/components/admin/admin-shell';
import a from '../admin/admin-shell.module.css';
import {useSidebarPin} from '@/lib/use-sidebar-pin';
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
  {key: 'lock-readiness', label: 'Tenant Action Center', icon: ShieldCheck, href: '/staff/lock-readiness'},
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
  {key: 'reviews', label: 'Request Reviews', icon: ClipboardCheck, href: '/staff/reviews'},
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
  {key: 'complaints-map', label: 'Complaints Map', icon: Globe, href: '/staff/complaints-map'},
  {
    key: 'handoff',
    label: 'Shift Handoff',
    icon: ClipboardList,
    href: '/staff/handoff',
  },
  {key: 'staff-management', label: 'Staff User Mgt', icon: UsersRound, href: '/staff/staff-management'},
] as const;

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
  const {pinned, toggle, side, toggleSide, moved} = useSidebarPin('staff');
  const [me, setMe] = useState<{name?: string} | null>(null);
  // The signed-in person's own name (pages pass a generic fallback while this loads).
  useEffect(() => {
    fetch('/api/operations/staff-me', {cache: 'no-store'})
      .then(response => (response.ok ? response.json() : null))
      .then(value => value && setMe(value))
      .catch(() => undefined);
  }, []);
  const name = me?.name || fallbackName;
  return (
    <div className={`${a.shell} ${s.shell} ${pinned ? '' : `${a.collapsed} ${s.collapsedRail}`} ${side === 'right' ? a.right : ''} ${moved ? (side === 'right' ? a.movedRight : a.movedLeft) : ''}`}>
      <aside
        className={`${a.sidebar} ${menu ? a.open : ''}`}
        aria-label="Staff navigation">
        <div className={a.logoRow}>
          <Link className={`${a.logo} ${s.logo}`} href="/staff/dashboard">
            <CloudUpload size={30} />
            <span>
              iSaveCloud
              <small>Staff Center</small>
            </span>
          </Link>
          <button
            type="button"
            className={`${a.pin} ${a.side}`}
            onClick={toggleSide}
            aria-label={side === 'left' ? 'Move sidebar to the right side' : 'Move sidebar to the left side'}
            title={side === 'left' ? 'Move sidebar to the right' : 'Move sidebar to the left'}>
            {side === 'left' ? <PanelRight size={16} /> : <PanelLeft size={16} />}
          </button>
          <button
            type="button"
            className={a.pin}
            onClick={toggle}
            aria-pressed={pinned}
            aria-label={pinned ? 'Unpin sidebar (collapse to icons)' : 'Pin sidebar open'}
            title={pinned ? 'Unpin sidebar' : 'Pin sidebar'}>
            {pinned ? <PinOff size={16} /> : <Pin size={16} />}
          </button>
        </div>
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
      </aside>
      <button
        type="button"
        className={a.edge}
        onClick={toggle}
        aria-label={pinned ? 'Collapse sidebar' : 'Expand sidebar'}
        title={pinned ? 'Collapse sidebar' : 'Expand sidebar'}>
        {pinned === (side === 'left') ? <ChevronLeft size={15} /> : <ChevronRight size={15} />}
      </button>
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
