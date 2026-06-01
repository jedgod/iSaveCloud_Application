import Link from "next/link";
import { ShieldCheck, Smartphone, MapPinned, Siren, FileText, LockKeyhole, CreditCard, Settings } from "lucide-react";
const items = [
  ["Dashboard", "/dashboard", ShieldCheck], ["Devices", "/devices", Smartphone], ["Location", "/location", MapPinned], ["Theft Mode", "/theft-mode", Siren], ["Recovery Report", "/recovery-report", FileText], ["Vault", "/vault", LockKeyhole], ["Billing", "/billing", CreditCard], ["Settings", "/settings", Settings]
] as const;
export function Sidebar() { return <aside className="min-h-screen w-72 border-r bg-white p-5"><div className="mb-8 text-2xl font-bold">iSave Cloud</div><nav className="space-y-2">{items.map(([label, href, Icon]) => <Link key={href} href={href} className="flex items-center gap-3 rounded-xl px-3 py-2 text-sm hover:bg-slate-100"><Icon size={18}/>{label}</Link>)}</nav></aside>; }
