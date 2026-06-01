"use client";

import { useMemo, useState } from "react";
import { BadgeCheck, Bell, CheckCircle2, Cloud, Copy, FileText, Gauge, Home, Lock, Plus, QrCode, Settings, Shield, ShieldCheck, Smartphone, Users, EyeOff, Pencil, MapPin } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SimpleSelect } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { generateDeviceId, generateSecretCode } from "@/lib/utils";

const idTypes = ["Government ID Card", "School ID", "Passport", "Birth Certificate"];
const countries = ["Philippines", "United States", "Ghana", "United Kingdom", "Canada", "United Arab Emirates", "Nigeria", "South Africa", "India", "Germany", "France", "Japan"];
const steps = ["Identify", "Verify", "Secure", "Confirm"];

function StepHeader() {
  return <div className="flex items-end justify-between border-b bg-white px-9 py-6">
    <div><h1 className="text-2xl font-semibold tracking-tight">New Device Registration</h1><p className="text-sm text-slate-500">Register your device in a few simple steps.</p></div>
    <div className="flex items-center gap-10">{steps.map((s,i)=><div key={s} className="relative text-center"><div className={`mx-auto grid h-9 w-9 place-items-center rounded-full border ${i===3?"border-blue-600 bg-blue-600 text-white":"border-slate-300 bg-white text-slate-500"}`}>{i+1}</div><p className={`mt-1 text-xs ${i===3?"text-blue-700":"text-slate-500"}`}>{s}</p>{i===3&&<div className="absolute -bottom-6 left-0 h-0.5 w-full bg-blue-600"/>}</div>)}</div>
  </div>
}

function Sidebar() { const items = [[Home,"Dashboard"],[ShieldCheck,"Register Device"],[Smartphone,"My Devices"],[Users,"Family"],[FileText,"Activity Log"],[Settings,"Settings"],[Bell,"Support"]] as const; return <aside className="fixed left-0 top-0 h-screen w-64 bg-[#061535] text-white">
  <div className="flex items-center gap-3 px-7 py-7"><div className="grid h-12 w-12 place-items-center rounded-2xl bg-blue-600"><Shield className="h-7 w-7"/></div><div><div className="text-2xl font-semibold">iSave</div><div className="text-xs text-slate-300">Secure. Track. Protect.</div></div></div>
  <nav className="mt-6 space-y-2 px-4">{items.map(([Icon,label])=><div key={label} className={`flex items-center gap-3 rounded-lg px-4 py-3 text-sm ${label==="Register Device"?"bg-blue-600":"text-slate-200 hover:bg-white/10"}`}><Icon className="h-5 w-5"/>{label}</div>)}</nav>
  <div className="absolute bottom-28 left-4 right-4 rounded-xl border border-blue-400/30 p-4"><p className="font-semibold">👑 Go Premium</p><p className="mt-2 text-sm text-slate-300">Unlock more storage, advanced protection and priority support.</p><Button className="mt-4 w-full">Upgrade Now</Button></div>
  <div className="absolute bottom-6 left-5 right-5 flex items-center gap-3 text-xs"><Avatar className="h-9 w-9"><AvatarImage src="https://images.unsplash.com/photo-1494790108377-be9c29b29330?q=80&w=200"/><AvatarFallback>JD</AvatarFallback></Avatar><div><p>Jane Dela Cruz</p><p className="text-slate-400">jane.delacruz@email.com</p></div></div>
</aside> }

function SectionTitle({n,children}:{n:number;children:React.ReactNode}){return <CardTitle><span className="grid h-7 w-7 place-items-center rounded-full bg-blue-600 text-sm text-white">{n}</span>{children}</CardTitle>}

export default function RegisterDevicePage() {
  const [deviceId] = useState(() => generateDeviceId());
  const [secret] = useState(() => generateSecretCode());
  const [primaryId, setPrimaryId] = useState("Government ID Card");
  const [secondaryId, setSecondaryId] = useState("School ID");
  const [country, setCountry] = useState("Philippines");
  const [security, setSecurity] = useState({ tracking: true, lockWipe: true, encryption: true });
  const twoIdsValid = primaryId !== secondaryId;
  const selectedIds = useMemo(() => [primaryId, secondaryId], [primaryId, secondaryId]);

  return <div className="min-h-screen bg-slate-50 pl-64 text-slate-900">
    <Sidebar /> <StepHeader />
    <main className="grid grid-cols-12 gap-5 p-5">
      <section className="col-span-7 space-y-5">
        <Card><CardHeader><SectionTitle n={1}>Core Identification</SectionTitle></CardHeader><CardContent className="grid grid-cols-2 gap-6">
          <div className="rounded-xl border p-5"><Label>Unique Device ID</Label><div className="mt-3 flex items-center gap-2"><span className="font-mono text-2xl font-semibold text-emerald-600">{deviceId}</span><Copy className="h-4 w-4 text-blue-600"/></div><Label className="mt-6 block">Secret Code (shown once)</Label><div className="mt-3 flex items-center gap-2 font-mono text-xl font-semibold text-emerald-600">{secret}<EyeOff className="h-4 w-4 text-slate-500"/></div></div>
          <div className="grid place-items-center"><div className="rounded-xl border bg-white p-3"><QrCode className="h-36 w-36 text-slate-950"/></div><p className="text-center text-xs text-slate-500">Scan to view device details</p></div>
        </CardContent></Card>

        <Card><CardHeader><SectionTitle n={2}>Personal Information</SectionTitle></CardHeader><CardContent className="grid grid-cols-[130px_1fr] gap-6">
          <div><Avatar className="h-28 w-28"><AvatarImage src="https://images.unsplash.com/photo-1494790108377-be9c29b29330?q=80&w=300"/><AvatarFallback>JD</AvatarFallback></Avatar><p className="mt-2 text-center text-xs">35 × 35</p></div>
          <div className="grid grid-cols-2 gap-4"><div><Label>Full Name</Label><Input defaultValue="Jane Marie Dela Cruz"/></div><div><Label>Email</Label><Input defaultValue="jane.delacruz@email.com"/></div><div><Label>Phone</Label><Input defaultValue="+63 912 345 6789"/></div><div><Label>Country</Label><SimpleSelect value={country} onChange={setCountry} options={countries}/></div><div className="col-span-2"><Label>Address</Label><Input defaultValue="123 Mango Street, Barangay 10, Cebu City, Cebu"/></div></div>
        </CardContent></Card>

        <Card><CardHeader><SectionTitle n={3}>ID Determination <span className="text-sm font-normal">(2 identifications validated)</span></SectionTitle></CardHeader><CardContent className="space-y-5">
          <div className="grid grid-cols-2 gap-4 rounded-xl border bg-blue-50/50 p-4"><div><Label>Primary ID Type</Label><SimpleSelect value={primaryId} onChange={setPrimaryId} options={idTypes}/></div><div><Label>Secondary ID Type</Label><SimpleSelect value={secondaryId} onChange={setSecondaryId} options={idTypes}/></div><div className="col-span-2 text-sm">{twoIdsValid ? <span className="text-emerald-700">✓ Exactly 2 different identifications selected.</span> : <span className="text-red-600">Choose two different ID types before registration.</span>}</div></div>
          {selectedIds.map((id, idx)=><div key={id} className="grid grid-cols-[180px_1fr] gap-5 border-b pb-5 last:border-b-0"><div><div className="mb-2 flex items-center gap-2 font-medium">{id}<Badge>Validated</Badge></div><div className="grid grid-cols-2 gap-2"><div className="grid h-20 place-items-center rounded-lg border bg-slate-100 text-xs">Front</div><div className="grid h-20 place-items-center rounded-lg border bg-slate-100 text-xs">Back</div></div></div><div className="grid grid-cols-3 gap-3"><div><Label>License / Document #</Label><Input defaultValue={idx===0?"D423-1987-123456":"NU-2021-04567"}/></div><div><Label>Year Issued</Label><Input defaultValue={idx===0?"2022":"2021"}/></div><div><Label>Expiry Date</Label><Input defaultValue={idx===0?"2032-03-15":"2025-06-30"}/></div></div></div>)}
        </CardContent></Card>

        <Card><CardHeader><SectionTitle n={4}>Device Information <Button variant="outline" size="sm" className="ml-auto"><Pencil className="mr-1 h-4 w-4"/>Edit</Button></SectionTitle></CardHeader><CardContent className="grid grid-cols-[130px_1fr] gap-5"><div className="grid h-36 place-items-center rounded-xl bg-slate-100"><Smartphone className="h-20 w-20 text-slate-700"/></div><div className="grid grid-cols-2 gap-3 text-sm">{[["Device Name / Nickname","Mom's iPhone 14"],["Brand & Model","Apple iPhone 14"],["OS Type & Version","iOS 17.5.1"],["IMEI","359123456789012"],["ESN","8901234567890123456"],["Serial","F17D3X6Q0G"],["Year Produced","2022"]].map(([k,v])=><div key={k}><Label>{k}</Label><Input defaultValue={v}/></div>)}<div className="col-span-2 rounded-lg border bg-blue-50 p-3 text-xs text-blue-700">Auto-detected on mobile device. Manual override available when using web desktop.</div></div></CardContent></Card>
      </section>

      <section className="col-span-5 space-y-5">
        <Card><CardHeader><SectionTitle n={5}>Purchase & Warranty</SectionTitle></CardHeader><CardContent className="space-y-4"><div className="flex items-center justify-between rounded-xl border p-4"><div className="flex items-center gap-3"><FileText className="text-blue-600"/><div><p className="font-medium">Receipt Uploaded</p><p className="text-xs text-slate-500">invoice_05242024.jpg <BadgeCheck className="inline h-4 w-4 text-emerald-600"/></p></div></div><Button variant="outline">View</Button></div><div className="grid grid-cols-2 gap-4 text-sm"><Label>Store Name</Label><p>Digimap Store - SM Cebu</p><Label>Date Purchased</Label><p>May 24, 2024</p><Label>Warranty Expiry</Label><p>May 23, 2026 <Badge className="ml-2">1 year warranty</Badge></p></div></CardContent></Card>
        <Card><CardHeader><SectionTitle n={6}>Security Setup</SectionTitle></CardHeader><CardContent className="space-y-4">{[["tracking",MapPin,"Enable Real-Time Tracking","Allow iSave to access your device location in real-time."],["lockWipe",Lock,"Enable Remote Lock & Wipe","Remotely lock or wipe your device when lost or stolen."],["encryption",Shield,"Encryption Setup","Enable end-to-end encryption to protect your data."]] .map(([key,Icon,title,desc]:any)=><div key={key} className="flex items-center justify-between border-b pb-4"><div className="flex items-center gap-4"><div className="grid h-12 w-12 place-items-center rounded-full bg-blue-50"><Icon className="text-blue-600"/></div><div><p className="font-medium">{title}</p><p className="text-sm text-slate-500">{desc}</p></div></div><Switch checked={(security as any)[key]} onCheckedChange={(v)=>setSecurity(s=>({...s,[key]:v}))}/></div>)}<div className="flex items-center justify-between"><div className="flex items-center gap-4"><div className="grid h-12 w-12 place-items-center rounded-full bg-blue-50"><Cloud className="text-blue-600"/></div><div><p className="font-medium">Cloud & Backup</p><p className="text-sm text-slate-500">Cloud Storage Allocation</p></div></div><Button variant="outline">25 GB</Button></div></CardContent></Card>
        <Card><CardHeader><SectionTitle n={7}>Confirmation & Family</SectionTitle></CardHeader><CardContent><div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5"><p className="font-medium text-emerald-700"><CheckCircle2 className="mr-2 inline h-5 w-5"/>Your device is ready to be registered!</p><div className="mt-4 grid grid-cols-[1fr_120px] gap-4"><div><Label>Device ID</Label><p className="font-mono text-xl font-semibold text-emerald-700">{deviceId}</p><Label className="mt-4 block">Secret Code</Label><p className="font-mono font-semibold text-emerald-700">{secret}</p></div><div className="grid place-items-center rounded-lg bg-white"><QrCode className="h-24 w-24"/></div></div></div><div className="mt-4 flex items-center gap-2"><span className="text-sm">Add to Family Group</span>{[1,2,3,4].map(i=><Avatar key={i} className="h-9 w-9"><AvatarFallback>U{i}</AvatarFallback></Avatar>)}<Button variant="outline" size="sm"><Plus className="h-4 w-4"/> Add Member</Button></div><Button disabled={!twoIdsValid} className="mt-4 w-full text-base"><Shield className="mr-2 h-5 w-5"/>Register Device</Button></CardContent></Card>
        <Card><CardHeader><SectionTitle n={8}>Initial Device Health Scan</SectionTitle></CardHeader><CardContent className="space-y-3">{[["OS Version","iOS 17.5.1"],["Root / Jailbreak Detection","No Jailbreak Detected"],["Encryption Status","Device is Encrypted"],["Security Patch","Up to date"]].map(([a,b])=><div key={a} className="grid grid-cols-[1fr_80px_1fr] items-center text-sm"><p>{a}</p><Badge>Passed</Badge><p className="text-slate-600">{b}</p></div>)}<div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-700"><CheckCircle2 className="mr-2 inline h-5 w-5"/>Initial scan completed successfully.</div></CardContent></Card>
      </section>
    </main>
    <footer className="flex justify-between border-t bg-white px-9 py-4 text-xs text-slate-500"><p>iSave keeps your devices, data, and loved ones protected.</p><p>End-to-end encrypted · Your privacy is our priority</p></footer>
  </div>;
}
