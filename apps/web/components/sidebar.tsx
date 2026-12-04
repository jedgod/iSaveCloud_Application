'use client';

import Link from 'next/link';
import {usePathname} from 'next/navigation';
import {
  Activity,
  CloudUpload,
  Database,
  FileText,
  Home,
  ChevronLeft,
  ChevronRight,
  LifeBuoy,
  PanelLeft,
  PanelRight,
  Pin,
  PinOff,
  Settings,
  Shield,
  ShieldCheck,
  ShieldHalf,
  Smartphone,
  Users,
  RotateCcw,
  Workflow,
} from 'lucide-react';
import {getCurrentUser} from '@/lib/current-user';
import {UserProfileDropdown} from '@/components/account/user-profile-dropdown';
import {useI18n} from '@/components/i18n-provider';
import type {MessageKey} from '@isavecloud/shared';
import css from './sidebar.module.css';

const items: ReadonlyArray<{
  icon: React.ElementType;
  labelKey: MessageKey;
  href: string;
}> = [
  {icon: Home, labelKey: 'nav.dashboard', href: '/dashboard'},
  {icon: ShieldHalf, labelKey: 'nav.protection', href: '/protection'},
  {icon: Workflow, labelKey: 'nav.automation', href: '/automation'},
  {icon: ShieldCheck, labelKey: 'nav.registerDevice', href: '/register-device'},
  {icon: Smartphone, labelKey: 'nav.devices', href: '/devices'},
  {icon: RotateCcw, labelKey: 'nav.recovery', href: '/recovery'},
  {icon: CloudUpload, labelKey: 'nav.backups', href: '/backup'},
  {icon: Users, labelKey: 'nav.family', href: '/sharing'},
  {icon: FileText, labelKey: 'nav.files', href: '/files'},
  {icon: Activity, labelKey: 'nav.activity', href: '/activity'},
  {icon: Settings, labelKey: 'nav.settings', href: '/settings'},
  {icon: LifeBuoy, labelKey: 'nav.support', href: '/support'},
];

export default function Sidebar({pinned = true, onTogglePin, side = 'left', onToggleSide, moved = false}: {
  pinned?: boolean;
  onTogglePin?: () => void;
  side?: 'left' | 'right';
  onToggleSide?: () => void;
  moved?: boolean;
}): React.JSX.Element {
  const right = side === 'right';
  const pathname = usePathname();
  const {t} = useI18n();
  const currentUser = getCurrentUser();
  const databaseAdmin = ['SUPER_ADMIN', 'DATABASE_ADMIN'].includes(
    currentUser.role.toUpperCase(),
  );
  const pageItems: typeof items = [
    ...items.slice(0, 11),
    {icon: Shield, labelKey: 'nav.vault', href: '/vault'},
    ...items.slice(11),
  ];
  const visibleItems = databaseAdmin
    ? [
        ...pageItems,
        {
          icon: Database,
          labelKey: 'nav.adminDatabase',
          href: '/admin/database',
        },
      ]
    : pageItems;

  return (
    <>
    <aside className={`w-full shrink-0 border-[#173452] bg-[#041633] text-white md:fixed md:top-0 md:flex md:h-screen md:w-60 md:flex-col ${right ? 'border-l md:right-0' : 'border-r md:left-0'} ${css.aside} ${pinned ? '' : css.rail} ${right ? css.right : ''} ${moved ? (right ? css.movedRight : css.movedLeft) : ''}`}>
      <div className={`relative flex items-center gap-3 px-5 py-5 md:pr-9 [@media(max-height:940px)]:md:py-3 ${css.brand}`}>
        <div className="grid h-12 w-12 shrink-0 place-items-center rounded-lg bg-blue-600 shadow-[0_8px_20px_rgba(37,99,235,.28)]">
          <Shield className="h-6 w-6" />
        </div>
        {onToggleSide ? (
          <button
            type="button"
            onClick={onToggleSide}
            aria-label={right ? 'Move sidebar to the left side' : 'Move sidebar to the right side'}
            title={right ? 'Move sidebar to the left' : 'Move sidebar to the right'}
            className={`absolute right-1.5 top-2 hidden h-7 w-7 place-items-center rounded-md text-slate-400 hover:bg-white/10 hover:text-white md:grid ${css.wide}`}>
            {right ? <PanelLeft className="h-4 w-4" /> : <PanelRight className="h-4 w-4" />}
          </button>
        ) : null}
        {onTogglePin ? (
          <button
            type="button"
            onClick={onTogglePin}
            aria-pressed={pinned}
            aria-label={pinned ? 'Unpin sidebar (collapse to icons)' : 'Pin sidebar open'}
            title={pinned ? 'Unpin sidebar' : 'Pin sidebar'}
            className={`absolute right-1.5 top-9 hidden h-7 w-7 place-items-center rounded-md text-slate-400 hover:bg-white/10 hover:text-white md:grid ${pinned ? '' : 'text-sky-300'} ${css.wide}`}>
            {pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
          </button>
        ) : null}
        <div className={`min-w-0 ${css.label}`}>
          <p className="text-2xl font-semibold tracking-tight">
            {t('web.register.isavecloud')}
          </p>
          <p className="text-xs text-slate-300">{t('sidebar.tagline')}</p>
        </div>
      </div>

      <nav
        aria-label="Main navigation"
        className={`flex gap-1.5 overflow-x-auto px-4 pb-3 md:block md:min-h-0 md:flex-1 md:space-y-1.5 md:overflow-y-auto [@media(max-height:940px)]:md:space-y-0.5 ${css.nav} ${css.navBox}`}>
        {visibleItems.map(item => {
          const isActive =
            pathname === item.href || pathname.startsWith(`${item.href}/`);

          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive ? 'page' : undefined}
              title={t(item.labelKey)}
              className={`flex shrink-0 items-center gap-3 whitespace-nowrap rounded-lg px-3 py-2.5 text-sm [@media(max-height:940px)]:md:py-1.5 ${css.item} ${
                isActive
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-200 hover:bg-white/10'
              }`}>
              <item.icon aria-hidden="true" className="h-5 w-5 shrink-0" />
              <span className={css.label}>{t(item.labelKey)}</span>
            </Link>
          );
        })}
      </nav>

      <div className={`mx-4 mt-auto hidden shrink-0 rounded-xl border border-blue-400/25 p-4 md:block [@media(max-height:940px)]:md:p-3 ${css.wide}`}>
        <p className="font-semibold">{t('sidebar.premiumTitle')}</p>
        <p className="mt-2 text-sm text-slate-300 [@media(max-height:940px)]:md:hidden">
          {t('sidebar.premiumText')}
        </p>
        <Link
          href="/billing"
          className="mt-4 block w-full rounded-lg bg-blue-600 py-2.5 text-center text-sm font-semibold hover:bg-blue-500 [@media(max-height:940px)]:md:mt-2 [@media(max-height:940px)]:md:py-1.5">
          {t('sidebar.upgrade')}
        </Link>
      </div>

      <div className={`mx-4 mt-3 shrink-0 border-t border-white/10 py-3 md:mb-5 md:mt-4 md:pb-0 [@media(max-height:940px)]:md:mb-2 [@media(max-height:940px)]:md:mt-2 [@media(max-height:940px)]:md:py-2 ${pinned ? '' : 'md:mt-auto'} ${css.profile}`}>
        <UserProfileDropdown side={side} />
      </div>
    </aside>
    {onTogglePin ? (
      <button
        type="button"
        onClick={onTogglePin}
        aria-label={pinned ? 'Collapse sidebar' : 'Expand sidebar'}
        title={pinned ? 'Collapse sidebar' : 'Expand sidebar'}
        className={`${css.edge} ${pinned ? '' : css.edgeCollapsed} ${right ? css.edgeRight : ''}`}>
        {pinned === !right ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
      </button>
    ) : null}
    </>
  );
}
