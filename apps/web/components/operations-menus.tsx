'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {createPortal} from 'react-dom';
import {
  Bell,
  Check,
  ChevronDown,
  ClipboardList,
  List,
  LogOut,
  ShieldCheck,
  UserRound,
  Monitor,
  Activity,
  Headphones,
  Globe,
} from 'lucide-react';
import {sessionStore} from '@/lib/auth';
import {authSessionStore} from '@/lib/auth-client';
import {containDialogFocus} from '@/lib/dialog-focus';
import s from './operations-menus.module.css';

type Notice = {
  id: string;
  title: string;
  detail?: string;
  category: 'security' | 'approval' | 'system';
  href: string;
};
type Environment = {name: string; current: boolean; url: string | null};
type Metadata = {
  user: {name: string; role: string; email: string};
  environments: Environment[];
  notifications: Notice[];
};
type MenuItem = {
  label: string;
  detail?: string;
  icon?: ReactNode;
  href?: string;
  action?: () => void;
  disabled?: boolean;
  /** Small caption rendered above this item (starts a new group). */
  section?: string;
  /** Status dot colour; the item then behaves as a selectable (radio) option. */
  dot?: string;
  checked?: boolean;
  badge?: string;
};

// Staff availability: green = active, yellow = idle (away), red = busy.
const STAFF_STATUS: Record<string, {label: string; color: string}> = {
  AVAILABLE: {label: 'Available', color: '#12ad6a'},
  AWAY: {label: 'Away', color: '#f3a500'},
  BUSY: {label: 'Busy', color: '#e03c43'},
};

function Dropdown({
  label,
  trigger,
  items,
  identity,
  open,
  onOpen,
  onClose,
}: {
  label: string;
  trigger: ReactNode;
  items: MenuItem[];
  identity?: Metadata['user'];
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  const wrapper = useRef<HTMLDivElement>(null),
    button = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<{
    left: number;
    top?: number;
    bottom?: number;
    maxHeight: number;
  }>({left: 0, top: 58, maxHeight: 500});
  const initialLast = useRef(false);
  useLayoutEffect(() => {
    if (!open) return;
    const position = () => {
      const anchor = button.current?.getBoundingClientRect();
      if (!anchor) return;
      const height = menu.current?.scrollHeight || 420;
      const below = window.innerHeight - anchor.bottom - 12;
      const above = anchor.top - 12;
      const upward = below < height && above > below;
      setPlacement({
        left: Math.max(
          8,
          Math.min(anchor.right - 320, window.innerWidth - 328),
        ),
        ...(upward
          ? {bottom: window.innerHeight - anchor.top + 6}
          : {top: anchor.bottom + 6}),
        maxHeight: Math.max(
          80,
          Math.min(window.innerHeight - 16, upward ? above : below),
        ),
      });
    };
    position();
    const controls = Array.from(
      menu.current?.querySelectorAll<HTMLElement>(
        '[role^="menuitem"]:not([disabled])',
      ) || [],
    );
    (initialLast.current ? controls.at(-1) : controls[0])?.focus();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [open, items.length, identity?.email, identity?.name, identity?.role]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!wrapper.current?.contains(target) && !menu.current?.contains(target))
        onClose();
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open, onClose]);
  const close = (restore = true) => {
    onClose();
    if (restore) button.current?.focus();
  };
  return (
    <div className={s.dropdown} ref={wrapper}>
      <button
        ref={button}
        className={s.trigger}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          initialLast.current = false;
          open ? close() : onOpen();
        }}
        onKeyDown={event => {
          if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
            event.preventDefault();
            initialLast.current = event.key === 'ArrowUp';
            onOpen();
          }
        }}>
        {trigger}
      </button>
      {open &&
        createPortal(
          <div
            ref={menu}
            className={s.menu}
            style={placement}
            role="menu"
            aria-label={label}
            onBlur={event => {
              if (
                event.relatedTarget &&
                !event.currentTarget.contains(event.relatedTarget as Node) &&
                !wrapper.current?.contains(event.relatedTarget as Node)
              )
                onClose();
            }}
            onKeyDown={event => {
              const controls = Array.from(
                menu.current?.querySelectorAll<HTMLElement>(
                  '[role^="menuitem"]:not([disabled])',
                ) || [],
              );
              const current = controls.indexOf(
                document.activeElement as HTMLElement,
              );
              if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                close();
                return;
              }
              if (event.key === 'Tab') {
                close(false);
                return;
              }
              if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
                event.preventDefault();
                const index =
                  event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                    ? controls.length - 1
                    : (current +
                        (event.key === 'ArrowDown' ? 1 : -1) +
                        controls.length) %
                      controls.length;
                controls[index]?.focus();
              } else if (
                event.key.length === 1 &&
                !event.ctrlKey &&
                !event.metaKey
              ) {
                const next = [
                  ...controls.slice(current + 1),
                  ...controls.slice(0, current + 1),
                ].find(item =>
                  item.textContent
                    ?.trim()
                    .toLowerCase()
                    .startsWith(event.key.toLowerCase()),
                );
                if (next) {
                  event.preventDefault();
                  next.focus();
                }
              }
            }}>
            {identity && (
              <div className={s.identity}>
                <span className={s.avatar}>{initials(identity.name)}</span>
                <div>
                  <strong>{identity.name}</strong>
                  <span>{identity.role}</span>
                  <small>{identity.email || 'Work email unavailable'}</small>
                </div>
              </div>
            )}
            {items.map((item, index) => (
              <div key={index} className={s.itemWrap}>
                {item.section && <div className={s.section}>{item.section}</div>}
                {item.href ? (
                  <a
                    role="menuitem"
                    href={item.href}
                    className={s.item}
                    onClick={() => close()}>
                    {item.icon}
                    <span>
                      {item.label}
                      {item.detail && <small>{item.detail}</small>}
                    </span>
                    {item.badge && <em className={s.badgeText}>{item.badge}</em>}
                  </a>
                ) : (
                  <button
                    type="button"
                    role={item.dot ? 'menuitemradio' : 'menuitem'}
                    aria-checked={item.dot ? Boolean(item.checked) : undefined}
                    className={s.item}
                    disabled={item.disabled}
                    onClick={() => {
                      close();
                      item.action?.();
                    }}>
                    {item.dot ? (
                      <i className={s.itemDot} style={{background: item.dot}} />
                    ) : (
                      item.icon
                    )}
                    <span className={item.checked ? s.selected : undefined}>
                      {item.label}
                      {item.detail && <small>{item.detail}</small>}
                    </span>
                    {item.checked && <Check size={15} className={s.check} />}
                  </button>
                )}
              </div>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(part => part[0])
      .join('')
      .toUpperCase() || 'IS'
  );
}

export default function OperationsMenus({
  mode,
  name,
  role,
}: {
  mode: 'admin' | 'staff';
  name?: string;
  role?: string;
}) {
  const [metadata, setMetadata] = useState<Metadata | null>(null);
  const [open, setOpen] = useState('');
  const [error, setError] = useState('');
  const [destination, setDestination] = useState<Environment | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const environmentOpener = useRef<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [staff, setStaff] = useState<{status: string; handoffPending: boolean} | null>(null);
  // Staff availability drives the status dot on the avatar and the Availability group in the menu.
  useEffect(() => {
    if (mode !== 'staff') return;
    fetch('/api/operations/staff-me', {cache: 'no-store'})
      .then(response => (response.ok ? response.json() : null))
      .then(value => value && setStaff({status: value.status, handoffPending: Boolean(value.handoffPending)}))
      .catch(() => undefined);
    const sync = (event: Event) => {
      const status = (event as CustomEvent<string>).detail;
      setStaff(current => (current ? {...current, status} : current));
    };
    window.addEventListener('isc-staff-status', sync);
    return () => window.removeEventListener('isc-staff-status', sync);
  }, [mode]);
  const setStatus = async (status: string) => {
    const before = staff;
    setStaff(current => (current ? {...current, status} : {status, handoffPending: false}));
    try {
      const response = await fetch('/api/operations/staff-me', {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({status}),
      });
      if (!response.ok) throw new Error('failed');
      window.dispatchEvent(new CustomEvent('isc-staff-status', {detail: status}));
    } catch {
      setStaff(before);
      setError('Could not change availability. Try again.');
    }
  };
  const current = STAFF_STATUS[staff?.status ?? 'AVAILABLE'] ?? STAFF_STATUS.AVAILABLE;
  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/operations/topbar', {
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('Menu data could not be loaded.');
      setMetadata(await response.json());
      setError('');
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Unable to load menus.',
      );
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (!destination) return;
    cancel.current?.focus();
    return () => environmentOpener.current?.focus();
  }, [destination]);
  const close = () => setOpen('');
  const user = metadata?.user || {
    name: name || 'Account',
    role: role || (mode === 'admin' ? 'Administrator' : 'Staff'),
    email: '',
  };
  const environments = metadata?.environments || [
    {name: 'Production', current: true, url: null},
    {name: 'Staging', current: false, url: null},
    {name: 'Sandbox', current: false, url: null},
  ];
  const notices = metadata?.notifications || [];
  const signOut = async () => {
    setBusy(true);
    try {
      await fetch('/api/operations/logout', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: '{}',
      });
      const response = await fetch('/api/auth/logout', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: '{}'});
      if (!response.ok)
        throw new Error('Unable to clear the current sign-in. Please retry.');
      authSessionStore.clear();
      sessionStore.clear();
      window.location.assign('/login');
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : 'Unable to sign out.',
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={s.menus}>
      <Dropdown
        label="Select environment"
        trigger={
          <>
            <span className={s.dot} />
            <span>
              {environments.find(item => item.current)?.name || 'Production'}
            </span>
            <ChevronDown size={14} />
          </>
        }
        items={environments.map(item => ({
          label: item.name,
          detail: item.current
            ? 'Current environment'
            : item.url
            ? 'Separate environment · sign-in may be required'
            : 'Not configured',
          disabled: !item.current && !item.url,
          action: () => {
            if (!item.current) {
              environmentOpener.current = document.activeElement as HTMLElement;
              setDestination(item);
            }
          },
        }))}
        open={open === 'environment'}
        onOpen={() => {
          setOpen('environment');
          void load();
        }}
        onClose={close}
      />
      <Dropdown
        label="Notifications"
        trigger={
          <>
            <Bell size={20} />
            {notices.length > 0 && <b className={s.badge}>{notices.length}</b>}
          </>
        }
        items={
          notices.length
            ? notices.map(item => ({
                label: item.title,
                detail: `${
                  item.category === 'approval'
                    ? 'Pending approval'
                    : item.category === 'security'
                    ? 'Security alert'
                    : 'System notice'
                }${item.detail ? ` · ${item.detail}` : ''}`,
                href: item.href,
              }))
            : [
                {
                  label: error
                    ? 'Retry loading notifications'
                    : 'No current notifications',
                  detail:
                    error ||
                    'Security alerts, pending approvals, and system notices appear here.',
                  action: () => void load(),
                },
              ]
        }
        open={open === 'notifications'}
        onOpen={() => {
          setOpen('notifications');
          void load();
        }}
        onClose={close}
      />
      <Dropdown
        label={`${mode === 'admin' ? 'Admin' : 'Staff'} profile menu`}
        trigger={
          <>
            <span className={s.avatarWrap}>
              <span className={s.avatar}>{initials(user.name)}</span>
              {mode === 'staff' && staff && (
                <i
                  className={s.statusDot}
                  style={{background: current.color}}
                  title={current.label}
                  aria-label={`Status: ${current.label}`}
                />
              )}
            </span>
            <span className={s.profileText}>
              {user.name}
              <small>{user.role}</small>
            </span>
            <ChevronDown size={14} />
          </>
        }
        identity={user}
        items={[
          {
            label: mode === 'staff' ? 'My Account' : 'Profile & preferences',
            icon: <UserRound size={17} />,
            href: mode === 'staff' ? '/staff/account' : '/settings/profile',
          },
          ...(mode === 'staff'
            ? [
                {
                  label: 'My Queue',
                  icon: <List size={17} />,
                  href: '/staff/queue?tab=mine',
                },
                ...Object.entries(STAFF_STATUS).map(([key, value], index) => ({
                  label: value.label,
                  dot: value.color,
                  checked: (staff?.status ?? 'AVAILABLE') === key,
                  section: index === 0 ? 'Availability' : undefined,
                  action: () => void setStatus(key),
                })),
                {
                  label: 'Shift Handoff',
                  icon: <ClipboardList size={17} />,
                  href: '/staff/handoff',
                  badge: staff?.handoffPending ? 'Pending' : undefined,
                  section: ' ',
                },
                {
                  label: 'Notification Preferences',
                  icon: <Bell size={17} />,
                  href: '/settings?tab=Notifications',
                },
              ]
            : []),
          {
            label: 'Security & MFA',
            icon: <ShieldCheck size={17} />,
            href: '/settings?tab=Security',
          },
          {
            label: 'Active sessions',
            icon: <Monitor size={17} />,
            href: '/settings?tab=Security#active-sessions',
          },
          {
            label: mode === 'admin' ? 'Admin activity' : 'Staff activity',
            icon: <Activity size={17} />,
            href: mode === 'admin' ? '/admin/audit' : '/staff/reports',
          },
          {
            label: mode === 'admin' ? 'Help & support' : 'Help & Support',
            icon: <Headphones size={17} />,
            href: mode === 'admin' ? '/admin/support' : '/staff/knowledge',
          },
          {
            label: busy ? 'Signing out…' : 'Sign out',
            icon: <LogOut size={17} />,
            disabled: busy,
            action: () => void signOut(),
            section: ' ',
          },
          ...(error
            ? [
                {
                  label: 'Retry loading identity',
                  detail: error,
                  action: () => void load(),
                },
              ]
            : []),
        ]}
        open={open === 'profile'}
        onOpen={() => {
          setOpen('profile');
          void load();
        }}
        onClose={close}
      />
      {error && !open && (
        <span className={s.error} role="status">
          {error}
        </span>
      )}
      {destination &&
        createPortal(
          <div className={s.scrim} onClick={() => setDestination(null)}>
            <section
              className={s.confirm}
              role="dialog"
              aria-modal="true"
              aria-labelledby="environment-confirm-title"
              onClick={event => event.stopPropagation()}
              onKeyDown={event => {
                if (event.key === 'Escape') setDestination(null);
                containDialogFocus(event);
              }}>
              <Globe size={24} />
              <h2 id="environment-confirm-title">
                Switch to {destination.name}?
              </h2>
              <p>
                You are leaving {environments.find(item => item.current)?.name}.
                The destination uses separate data and may require a new
                sign-in.
              </p>
              <p className={s.destination}>{destination.url}</p>
              <div>
                <button ref={cancel} onClick={() => setDestination(null)}>
                  Stay here
                </button>
                <button
                  onClick={() => {
                    if (destination.url)
                      window.location.assign(
                        `${destination.url}/${mode}/dashboard`,
                      );
                  }}>
                  Switch environment
                </button>
              </div>
            </section>
          </div>,
          document.body,
        )}
    </div>
  );
}
