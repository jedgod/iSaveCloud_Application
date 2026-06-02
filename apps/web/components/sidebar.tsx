'use client';

import Link from 'next/link';
import {usePathname} from 'next/navigation';
import {
  Bell,
  FileText,
  Home,
  Settings,
  Shield,
  ShieldCheck,
  Smartphone,
  Users,
  RotateCcw,
} from 'lucide-react';
import {getCurrentUser} from '@/lib/current-user';

const items = [
  {icon: Home, label: 'Dashboard', href: '/dashboard'},
  {icon: ShieldCheck, label: 'Register Device', href: '/register-device'},
  {icon: Smartphone, label: 'My Devices', href: '/devices'},
  {icon: RotateCcw, label: 'Recovery Device', href: '/recovery'},
  {icon: Users, label: 'Family', href: '/sharing'},
  {icon: FileText, label: 'Activity Log', href: '/files'},
  {icon: Settings, label: 'Settings', href: '/settings'},
  {icon: Bell, label: 'Support', href: '/vault'},
] as const;

export default function Sidebar(): React.JSX.Element {
  const pathname = usePathname();
  const currentUser = getCurrentUser();
  const initials =
    currentUser.fullName
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map(part => part[0]?.toUpperCase() ?? '')
      .join('') || 'IS';

  return (
    <aside className="hidden h-screen w-64 shrink-0 bg-[#04163b] text-white md:fixed md:left-0 md:top-0 md:flex md:flex-col">
      <div className="flex items-center gap-3 px-6 py-6">
        <div className="grid h-11 w-11 place-items-center rounded-xl bg-blue-600">
          <Shield className="h-6 w-6" />
        </div>
        <div>
          <p className="text-2xl font-semibold">iSave</p>
          <p className="text-xs text-slate-300">Secure. Track. Protect.</p>
        </div>
      </div>

      <nav className="space-y-2 overflow-y-auto px-4 pb-4">
        {items.map(item => {
          const isActive = pathname === item.href;

          return (
            <Link
              key={item.label}
              href={item.href}
              className={`flex items-center gap-3 rounded-lg px-4 py-3 text-sm ${
                isActive
                  ? 'bg-blue-600 text-white'
                  : 'text-slate-200 hover:bg-white/10'
              }`}>
              <item.icon className="h-5 w-5" />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="mx-4 mt-auto rounded-xl border border-blue-400/25 p-4">
        <p className="font-semibold">Go Premium</p>
        <p className="mt-2 text-sm text-slate-300">
          Unlock more storage and advanced device protection.
        </p>
        <Link
          href="/billing"
          className="mt-4 block w-full rounded-lg bg-blue-600 py-2.5 text-center text-sm font-semibold hover:bg-blue-500">
          Upgrade Now
        </Link>
      </div>

      <div className="mx-4 mb-5 mt-4 flex items-center gap-3 border-t border-white/10 pt-4 text-xs">
        <div className="grid h-9 w-9 place-items-center rounded-full bg-slate-300 text-slate-900">
          {initials}
        </div>
        <div>
          <p>{currentUser.fullName}</p>
          <p className="text-slate-400">{currentUser.email}</p>
        </div>
      </div>
    </aside>
  );
}
