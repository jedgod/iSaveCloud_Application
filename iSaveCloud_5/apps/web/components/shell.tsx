"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Cloud, Folder, Lock, Share2, Smartphone, RefreshCw, CreditCard, Settings, Shield, Upload, Trash2, LogOut } from "lucide-react";
import { logout, useMe } from "@/lib/auth";
const nav = [
  ["/dashboard", "Dashboard", Cloud], ["/files", "Files", Folder], ["/upload", "Upload Center", Upload], ["/vault", "Secure Vault", Lock],
  ["/sharing", "Shared Links", Share2], ["/devices", "Devices", Smartphone], ["/backup", "Auto Backup", RefreshCw], ["/trash", "Trash", Trash2],
  ["/billing", "Billing", CreditCard], ["/security", "Security", Shield], ["/settings", "Settings", Settings]
] as const;
export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname(); const { data: me } = useMe();
  return <div className="min-h-screen grid grid-cols-[270px_1fr]">
    <aside className="bg-slate-950 text-white p-5 flex flex-col gap-5">
      <div><div className="text-2xl font-black">iSaveCloud</div><div className="text-xs text-slate-400">Secure Drive + Vault</div></div>
      <nav className="flex-1 space-y-1">{nav.map(([href,label,Icon]) => <Link key={href} href={href} className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm ${path===href?'bg-blue-600':'hover:bg-slate-800'}`}><Icon size={18}/>{label}</Link>)}</nav>
      <div className="rounded-2xl bg-slate-900 p-3"><div className="text-sm font-semibold">{me?.name ?? "User"}</div><div className="text-xs text-slate-400">{me?.email ?? "Not signed in"}</div><button onClick={logout} className="mt-3 flex items-center gap-2 text-xs text-red-300"><LogOut size={14}/> Sign out</button></div>
    </aside>
    <main className="p-8 overflow-auto">{children}</main>
  </div>;
}
export function PageTitle({ title, subtitle }: { title: string; subtitle: string }) { return <div className="mb-6"><h1 className="text-3xl font-black">{title}</h1><p className="text-slate-500">{subtitle}</p></div>; }
export function Card({ children, className="" }: { children: React.ReactNode; className?: string }) { return <div className={`rounded-3xl border bg-white p-5 shadow-sm ${className}`}>{children}</div>; }
