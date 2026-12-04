'use client';

import {useState, type ReactNode} from 'react';
import OperationsMenus from '@/components/operations-menus';
import Link from 'next/link';
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Bell,
  ClipboardCheck,
  CloudUpload,
  CreditCard,
  Crown,
  Database,
  FileText,
  Globe,
  Folder,
  Headphones,
  Home,
  Link as LinkIcon,
  MapPinned,
  Menu,
  Monitor,
  PanelLeft,
  PanelRight,
  Pin,
  PinOff,
  Search,
  Settings,
  Scale,
  ShieldCheck,
  Users,
  UsersRound,
  Workflow,
} from 'lucide-react';
import {useSidebarPin} from '@/lib/use-sidebar-pin';
import s from './admin-shell.module.css';

// Pages that exist today have an href; the rest are listed but not yet available.
const navigation = [
  {key: 'overview', label: 'Overview', icon: Home, href: '/admin/dashboard'},
  {key: 'admin-center', label: 'Admin Center', icon: Crown, href: '/admin/admin-center'},
  {key: 'users', label: 'Users & Teams', icon: Users, href: '/admin/users'},
  {key: 'staff', label: 'Staff Management', icon: UsersRound, href: '/admin/staff'},
  {key: 'mapping', label: 'Mapping', icon: Globe, href: '/admin/mapping'},
  {key: 'complaints-map', label: 'Complaints Map', icon: MapPinned, href: '/admin/complaints-map'},
  {
    key: 'storage',
    label: 'Storage & Plans',
    icon: Database,
    href: '/admin/storage',
  },
  {key: 'files', label: 'Files & Sharing', icon: Folder, href: '/admin/files'},
  {
    key: 'security',
    label: 'Security Center',
    icon: ShieldCheck,
    href: '/admin/security',
  },
  {key: 'automation', label: 'Workflow & Automation', icon: Workflow, href: '/admin/automation'},
  {key: 'approvals', label: 'Pending Approvals', icon: ClipboardCheck, href: '/admin/reviews'},
  {
    key: 'devices',
    label: 'Devices & Sessions',
    icon: Monitor,
    href: '/admin/devices',
  },
  {key: 'ownership', label: 'Ownership Reviews', icon: ShieldCheck, href: '/admin/ownership-reviews'},
  {key: 'billing', label: 'Billing', icon: CreditCard, href: '/admin/billing'},
  {key: 'catalog', label: 'Device Catalog', icon: Monitor, href: '/admin/catalog'},
  {
    key: 'support',
    label: 'Support Tickets',
    icon: Headphones,
    href: '/admin/support',
  },
  {key: 'analytics', label: 'System Analytics', icon: BarChart3, href: '/admin/analytics'},
  {key: 'audit', label: 'Audit Logs', icon: FileText, href: '/admin/audit'},
  {key: 'legal-holds', label: 'Legal Holds', icon: Scale, href: '/admin/legal-holds'},
  {
    key: 'integrations',
    label: 'Integrations',
    icon: LinkIcon,
    href: '/admin/integrations',
  },
  {
    key: 'settings',
    label: 'System Settings',
    icon: Settings,
    href: '/admin/settings',
  },
] as const;

export type AdminNavKey = (typeof navigation)[number]['key'];

export function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(part => part[0]?.toUpperCase())
      .join('') || '?'
  );
}

export default function AdminShell({
  active,
  adminName,
  adminRole,
  alerts = 0,
  search,
  onSearch,
  searchLabel = 'Search',
  onBell,
  children,
}: {
  active: AdminNavKey;
  adminName: string;
  adminRole: string;
  alerts?: number;
  search?: string;
  onSearch?: (value: string) => void;
  searchLabel?: string;
  onBell?: () => void;
  children: ReactNode;
}) {
  const [menu, setMenu] = useState(false);
  const {pinned, toggle, side, toggleSide, moved} = useSidebarPin('admin');
  return (
    <div className={`${s.shell} ${pinned ? '' : s.collapsed} ${side === 'right' ? s.right : ''} ${moved ? (side === 'right' ? s.movedRight : s.movedLeft) : ''}`}>
      <aside
        className={`${s.sidebar} ${menu ? s.open : ''}`}
        aria-label="Administration navigation">
        <div className={s.logoRow}>
          <Link className={s.logo} href="/admin/dashboard">
            <CloudUpload size={30} /> <span>iSaveCloud</span>
          </Link>
          <button
            type="button"
            className={`${s.pin} ${s.side}`}
            onClick={toggleSide}
            aria-label={side === 'left' ? 'Move sidebar to the right side' : 'Move sidebar to the left side'}
            title={side === 'left' ? 'Move sidebar to the right' : 'Move sidebar to the left'}>
            {side === 'left' ? <PanelRight size={16} /> : <PanelLeft size={16} />}
          </button>
          <button
            type="button"
            className={s.pin}
            onClick={toggle}
            aria-pressed={pinned}
            aria-label={pinned ? 'Unpin sidebar (collapse to icons)' : 'Pin sidebar open'}
            title={pinned ? 'Unpin sidebar' : 'Pin sidebar'}>
            {pinned ? <PinOff size={16} /> : <Pin size={16} />}
          </button>
        </div>
        <nav className={s.nav}>
          {navigation.map(item => {
            const Icon = item.icon;
            const current = item.key === active;
            return (
              <Link
                key={item.key}
                href={item.href}
                className={s.navItem}
                aria-current={current ? 'page' : undefined}
                title={item.label}
                onClick={() => setMenu(false)}>
                <Icon size={19} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
        <div className={s.sidebarBottom}>
          <ShieldCheck size={19} />
          <span>Administration · Restricted workspace</span>
        </div>
      </aside>
      <button
        type="button"
        className={s.edge}
        onClick={toggle}
        aria-label={pinned ? 'Collapse sidebar' : 'Expand sidebar'}
        title={pinned ? 'Collapse sidebar' : 'Expand sidebar'}>
        {pinned === (side === 'left') ? <ChevronLeft size={15} /> : <ChevronRight size={15} />}
      </button>
      {menu ? (
        <div
          className={`${s.scrim} ${s.show}`}
          onClick={() => setMenu(false)}
        />
      ) : null}
      <div className={s.main}>
        <header className={s.topbar}>
          <button
            className={s.menuButton}
            aria-label="Toggle navigation"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}>
            <Menu size={20} />
          </button>
          <label className={s.search}>
            <Search size={17} />
            <input
              aria-label={searchLabel}
              placeholder={searchLabel}
              value={search ?? ''}
              onChange={event => onSearch?.(event.target.value)}
              readOnly={!onSearch}
            />
            <kbd>⌘ K</kbd>
          </label>
          <OperationsMenus mode="admin" name={adminName} role={adminRole} />
        </header>
        <main className={s.content}>{children}</main>
      </div>
    </div>
  );
}
