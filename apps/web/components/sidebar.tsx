'use client';

import Link from 'next/link';
import {usePathname} from 'next/navigation';
import {
  Activity,
  CloudUpload,
  Database,
  FileText,
  Home,
  LifeBuoy,
  Settings,
  Shield,
  ShieldCheck,
  ShieldHalf,
  Smartphone,
  Users,
  RotateCcw,
} from 'lucide-react';
import {getCurrentUser} from '@/lib/current-user';
import {UserProfileDropdown} from '@/components/account/user-profile-dropdown';
import {useI18n} from '@/components/i18n-provider';
import type {MessageKey} from '@isavecloud/shared';

const items: ReadonlyArray<{
  icon: React.ElementType;
  labelKey: MessageKey;
  href: string;
}> = [
  {icon: Home, labelKey: 'nav.dashboard', href: '/dashboard'},
  {icon: ShieldHalf, labelKey: 'nav.protection', href: '/protection'},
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

export default function Sidebar(): React.JSX.Element {
  const pathname = usePathname();
  const {t} = useI18n();
  const currentUser = getCurrentUser();
  const databaseAdmin = ['SUPER_ADMIN', 'DATABASE_ADMIN'].includes(
    currentUser.role.toUpperCase(),
  );
  const pageItems =
    pathname.startsWith('/sharing') || pathname.startsWith('/activity')
      ? [
          ...items.slice(0, 10),
          {icon: Shield, labelKey: 'nav.vault', href: '/vault'},
          ...items.slice(10),
        ]
      : items;
  const visibleItems = databaseAdmin
    ? [
        ...pageItems,
        {icon: Database, labelKey: 'nav.adminDatabase', href: '/admin/database'},
      ]
    : pageItems;

  return (
    <aside className="hidden h-screen w-60 shrink-0 border-r border-[#173452] bg-[#041633] text-white md:fixed md:left-0 md:top-0 md:flex md:flex-col">
      <div className="flex items-center gap-3 px-5 py-5">
        <div className="grid h-12 w-12 place-items-center rounded-lg bg-blue-600 shadow-[0_8px_20px_rgba(37,99,235,.28)]">
          <Shield className="h-6 w-6" />
        </div>
        <div>
          <p className="text-2xl font-semibold tracking-tight">{t('web.register.isavecloud')}</p>
          <p className="text-xs text-slate-300">{t('sidebar.tagline')}</p>
        </div>
      </div>

      <nav className="space-y-1.5 overflow-y-auto px-4 pb-3">
        {visibleItems.map(item => {
          const isActive =
            pathname === item.href || pathname.startsWith(`${item.href}/`);

          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm ${
                isActive
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-200 hover:bg-white/10'
              }`}>
              <item.icon className="h-5 w-5" />
              {t(item.labelKey)}
            </Link>
          );
        })}
      </nav>

      <div className="mx-4 mt-auto rounded-xl border border-blue-400/25 p-4">
        <p className="font-semibold">{t('sidebar.premiumTitle')}</p>
        <p className="mt-2 text-sm text-slate-300">
          {t('sidebar.premiumText')}
        </p>
        <Link
          href="/billing"
          className="mt-4 block w-full rounded-lg bg-blue-600 py-2.5 text-center text-sm font-semibold hover:bg-blue-500">
          {t('sidebar.upgrade')}
        </Link>
      </div>

      <div className="mx-4 mb-5 mt-4 border-t border-white/10 pt-3">
        <UserProfileDropdown />
      </div>
    </aside>
  );
}
