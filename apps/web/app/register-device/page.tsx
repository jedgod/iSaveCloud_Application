'use client';

import React, {useMemo, useState} from 'react';
import {
  CheckCircle2,
  Cloud,
  Copy,
  Lock,
  MapPin,
  Pencil,
  Plus,
  QrCode,
  Shield,
  Smartphone,
} from 'lucide-react';
import {AppShell} from '../../components/app-shell';

const steps = ['Identify', 'Verify', 'Secure', 'Confirm'];
const idTypes = [
  'Government ID Card',
  'School ID',
  'Passport',
  'Birth Certificate',
];
const countries = [
  'Philippines',
  'United States',
  'Ghana',
  'United Kingdom',
  'Canada',
];

function generateCode(prefix: string, len: number): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = prefix;
  for (let i = 0; i < len; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
    if (i === 2 || i === 7) {
      out += '-';
    }
  }
  return out.replace(/-$/, '');
}

function StepHeader(): React.JSX.Element {
  return (
    <header className="border-b bg-white px-5 py-5 md:px-8">
      <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            New Device Registration
          </h1>
          <p className="text-sm text-slate-500">
            Register your device in a few simple steps.
          </p>
        </div>
        <div className="flex items-center gap-6 md:gap-10">
          {steps.map((step, index) => (
            <div key={step} className="text-center">
              <div
                className={`mx-auto grid h-8 w-8 place-items-center rounded-full border text-xs font-semibold ${
                  index === 3
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-300 bg-white text-slate-500'
                }`}>
                {index + 1}
              </div>
              <p
                className={`mt-1 text-xs ${
                  index === 3 ? 'text-blue-700' : 'text-slate-500'
                }`}>
                {step}
              </p>
            </div>
          ))}
        </div>
      </div>
    </header>
  );
}

function SectionTitle({
  n,
  title,
  subtitle,
}: {
  n: number;
  title: string;
  subtitle?: string;
}): React.JSX.Element {
  return (
    <div className="mb-4 flex items-center gap-2">
      <span className="grid h-7 w-7 place-items-center rounded-full bg-blue-600 text-sm font-semibold text-white">
        {n}
      </span>
      <h2 className="text-[17px] font-semibold text-blue-800">{title}</h2>
      {subtitle ? (
        <span className="text-sm text-slate-500">{subtitle}</span>
      ) : null}
    </div>
  );
}

function Card({children}: {children: React.ReactNode}): React.JSX.Element {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm md:p-5">
      {children}
    </section>
  );
}

function TextField({
  label,
  value,
}: {
  label: string;
  value: string;
}): React.JSX.Element {
  return (
    <div>
      <p className="text-xs text-slate-500">{label}</p>
      <input
        value={value}
        readOnly
        aria-label={label}
        title={label}
        className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm"
      />
    </div>
  );
}

export default function RegisterDevicePage(): React.JSX.Element {
  const [deviceId] = useState(() => generateCode('ISC-', 10));
  const [secretCode] = useState(() => generateCode('J7', 10).replace(/-/g, ''));
  const [primaryId, setPrimaryId] = useState('Government ID Card');
  const [secondaryId, setSecondaryId] = useState('School ID');
  const [country, setCountry] = useState('Philippines');
  const [security, setSecurity] = useState({
    tracking: true,
    lockWipe: true,
    encryption: true,
  });
  const [message, setMessage] = useState('');

  const twoIdsValid = primaryId !== secondaryId;
  const selectedIds = useMemo(
    () => [primaryId, secondaryId],
    [primaryId, secondaryId],
  );

  return (
    <AppShell
      backgroundClassName="bg-slate-100 text-slate-900"
      contentClassName="px-0 pb-0">
      <StepHeader />

      <main className="grid grid-cols-1 gap-5 p-5 xl:grid-cols-12">
        <div className="space-y-5 xl:col-span-7">
          <Card>
            <SectionTitle n={1} title="Core Identification" />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-lg border border-slate-200 p-4">
                <p className="text-xs text-slate-500">Unique Device ID</p>
                <div className="mt-2 flex items-center gap-2 text-2xl font-semibold text-emerald-600">
                  <span className="font-mono text-xl md:text-2xl">
                    {deviceId}
                  </span>
                  <Copy className="h-4 w-4 text-blue-600" />
                </div>
                <p className="mt-5 text-xs text-slate-500">
                  Secret Code (shown once)
                </p>
                <p className="mt-2 font-mono text-lg font-semibold text-emerald-600">
                  {secretCode}
                </p>
              </div>
              <div className="grid place-items-center rounded-lg border border-slate-200 p-4">
                <div className="grid h-32 w-32 place-items-center rounded-md border bg-white">
                  <QrCode className="h-24 w-24" />
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  Scan to view device details
                </p>
              </div>
            </div>
          </Card>

          <Card>
            <SectionTitle n={2} title="Personal Information" />
            <div className="grid grid-cols-1 gap-5 md:grid-cols-[120px_1fr]">
              <div>
                <div className="grid h-28 w-28 place-items-center overflow-hidden rounded-lg bg-slate-100">
                  <span className="text-sm text-slate-500">35 x 35</span>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <TextField label="Full Name" value="Jane Marie Dela Cruz" />
                <TextField label="Email" value="jane.delacruz@email.com" />
                <TextField label="Phone" value="+63 912 345 6789" />
                <div>
                  <p className="text-xs text-slate-500">Country</p>
                  <select
                    value={country}
                    onChange={event => setCountry(event.target.value)}
                    aria-label="Country"
                    title="Country"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
                    {countries.map(value => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="md:col-span-2">
                  <TextField
                    label="Address"
                    value="123 Mango Street, Barangay 10, Cebu City, Philippines"
                  />
                </div>
              </div>
            </div>
          </Card>

          <Card>
            <SectionTitle
              n={3}
              title="ID Determination"
              subtitle="(2 identifications validated)"
            />
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-4">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <p className="text-xs text-slate-500">Primary ID Type</p>
                  <select
                    value={primaryId}
                    onChange={event => setPrimaryId(event.target.value)}
                    aria-label="Primary ID Type"
                    title="Primary ID Type"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
                    {idTypes.map(value => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Secondary ID Type</p>
                  <select
                    value={secondaryId}
                    onChange={event => setSecondaryId(event.target.value)}
                    aria-label="Secondary ID Type"
                    title="Secondary ID Type"
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
                    {idTypes.map(value => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <p
                className={`mt-3 text-sm ${
                  twoIdsValid ? 'text-emerald-700' : 'text-red-600'
                }`}>
                {twoIdsValid
                  ? 'Two unique identifications selected and validated.'
                  : 'Please choose two different ID types before registration.'}
              </p>
            </div>

            <div className="mt-4 space-y-4">
              {selectedIds.map((value, index) => (
                <div
                  key={`${value}-${index}`}
                  className="grid grid-cols-1 gap-4 border-b border-slate-200 pb-4 last:border-b-0">
                  <div className="flex items-center gap-2">
                    <p className="font-semibold">{value}</p>
                    <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs text-emerald-700">
                      Validated
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    <TextField
                      label="License #"
                      value={index === 0 ? 'D423-1987-123456' : 'NU-2021-04567'}
                    />
                    <TextField
                      label="Year Issued"
                      value={index === 0 ? '2022' : '2021'}
                    />
                    <TextField
                      label="Expiry Date"
                      value={index === 0 ? '2032-03-15' : '2025-06-30'}
                    />
                  </div>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <div className="mb-4 flex items-center justify-between">
              <SectionTitle n={4} title="Device Information" />
              <button
                type="button"
                onClick={() =>
                  setMessage(
                    'Device details can be edited from the device profile after registration.',
                  )
                }
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-600">
                <Pencil className="h-3.5 w-3.5" />
                Edit
              </button>
            </div>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-[120px_1fr]">
              <div className="grid h-32 place-items-center rounded-lg bg-slate-100">
                <Smartphone className="h-20 w-20 text-slate-600" />
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <TextField label="Device Name" value="Mom's iPhone 14" />
                <TextField label="Brand & Model" value="Apple iPhone 14" />
                <TextField label="OS Type & Version" value="iOS 17.5.1" />
                <TextField label="IMEI" value="359123456789012" />
                <TextField label="ESN" value="8901234567890123456" />
                <TextField label="Serial" value="F17D3X6Q0G" />
              </div>
            </div>
          </Card>
        </div>

        <div className="space-y-5 xl:col-span-5">
          <Card>
            <SectionTitle n={5} title="Purchase & Warranty" />
            <div className="rounded-lg border border-slate-200 p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="font-semibold">Receipt Uploaded</p>
                  <p className="text-xs text-slate-500">invoice_05242024.jpg</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setMessage(
                      'Receipt preview will open after a receipt is attached to this registration.',
                    )
                  }
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold">
                  View
                </button>
              </div>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2 text-sm">
              <p className="text-slate-500">Store Name</p>
              <p>Digimap Store - SM Cebu</p>
              <p className="text-slate-500">Date Purchased</p>
              <p>May 24, 2024</p>
              <p className="text-slate-500">Warranty Expiry</p>
              <p>
                May 23, 2026{' '}
                <span className="ml-1 rounded bg-emerald-100 px-2 py-0.5 text-xs text-emerald-700">
                  1 year warranty
                </span>
              </p>
            </div>
          </Card>

          <Card>
            <SectionTitle n={6} title="Security Setup" />
            <div className="space-y-3">
              {[
                {
                  key: 'tracking',
                  icon: MapPin,
                  title: 'Enable Real-Time Tracking',
                  desc: 'Allow iSave to access your location in real-time.',
                },
                {
                  key: 'lockWipe',
                  icon: Lock,
                  title: 'Enable Remote Lock & Wipe',
                  desc: 'Remotely lock or wipe your device when lost or stolen.',
                },
                {
                  key: 'encryption',
                  icon: Shield,
                  title: 'Encryption Setup',
                  desc: 'Enable end-to-end encryption to protect your data.',
                },
              ].map(item => (
                <div
                  key={item.key}
                  className="flex items-center justify-between rounded-lg border border-slate-200 p-3">
                  <div className="flex items-center gap-3">
                    <div className="grid h-10 w-10 place-items-center rounded-full bg-blue-50">
                      <item.icon className="h-5 w-5 text-blue-600" />
                    </div>
                    <div>
                      <p className="text-sm font-semibold">{item.title}</p>
                      <p className="text-xs text-slate-500">{item.desc}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Toggle ${item.title}`}
                    title={`Toggle ${item.title}`}
                    onClick={() =>
                      setSecurity(current => ({
                        ...current,
                        [item.key]: !current[item.key as keyof typeof current],
                      }))
                    }
                    className={`relative h-7 w-12 rounded-full transition ${
                      security[item.key as keyof typeof security]
                        ? 'bg-blue-600'
                        : 'bg-slate-300'
                    }`}>
                    <span
                      className={`absolute top-1 h-5 w-5 rounded-full bg-white transition ${
                        security[item.key as keyof typeof security]
                          ? 'right-1'
                          : 'left-1'
                      }`}
                    />
                  </button>
                </div>
              ))}
              <div className="flex items-center justify-between rounded-lg border border-slate-200 p-3">
                <div className="flex items-center gap-3">
                  <div className="grid h-10 w-10 place-items-center rounded-full bg-blue-50">
                    <Cloud className="h-5 w-5 text-blue-600" />
                  </div>
                  <div>
                    <p className="text-sm font-semibold">Cloud & Backup</p>
                    <p className="text-xs text-slate-500">
                      Cloud Storage Allocation
                    </p>
                  </div>
                </div>
                <span className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold">
                  25 GB
                </span>
              </div>
            </div>
          </Card>

          <Card>
            <SectionTitle n={7} title="Confirmation & Family" />
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4">
              <p className="font-semibold text-emerald-700">
                <CheckCircle2 className="mr-1 inline h-5 w-5" />
                Your device is ready to be registered!
              </p>
              <div className="mt-3 grid grid-cols-[1fr_96px] gap-3">
                <div>
                  <p className="text-xs text-slate-500">Device ID</p>
                  <p className="font-mono text-xl font-semibold text-emerald-700">
                    {deviceId}
                  </p>
                  <p className="mt-2 text-xs text-slate-500">Secret Code</p>
                  <p className="font-mono font-semibold text-emerald-700">
                    {secretCode}
                  </p>
                </div>
                <div className="grid place-items-center rounded-lg bg-white">
                  <QrCode className="h-16 w-16" />
                </div>
              </div>
            </div>
            <div className="mt-4 flex items-center gap-2">
              <span className="text-sm text-slate-700">
                Add to Family Group
              </span>
              {[1, 2, 3, 4].map(value => (
                <span
                  key={value}
                  className="grid h-8 w-8 place-items-center rounded-full bg-slate-200 text-xs text-slate-700">
                  U{value}
                </span>
              ))}
              <button
                type="button"
                onClick={() =>
                  setMessage(
                    'Family member invites can be added after the device registration is saved.',
                  )
                }
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-semibold">
                <Plus className="h-3.5 w-3.5" /> Add Member
              </button>
            </div>
            <button
              type="button"
              disabled={!twoIdsValid}
              onClick={() =>
                setMessage(
                  'Device registration is ready. Connect this button to the registration API to persist it.',
                )
              }
              className="mt-4 w-full rounded-lg bg-blue-600 py-3 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:bg-slate-300">
              <Shield className="mr-1 inline h-4 w-4" /> Register Device
            </button>
            {message ? (
              <p className="mt-3 rounded-lg border border-blue-100 bg-blue-50 p-3 text-sm text-blue-700">
                {message}
              </p>
            ) : null}
          </Card>

          <Card>
            <SectionTitle n={8} title="Initial Device Health Scan" />
            <div className="space-y-2 text-sm">
              {[
                ['OS Version', 'iOS 17.5.1'],
                ['Root / Jailbreak Detection', 'No Jailbreak Detected'],
                ['Encryption Status', 'Device is Encrypted'],
                ['Security Patch', 'Up to date'],
              ].map(item => (
                <div
                  key={item[0]}
                  className="grid grid-cols-[1fr_auto] items-center rounded-lg border border-slate-200 p-2.5">
                  <p>{item[0]}</p>
                  <span className="rounded bg-emerald-100 px-2 py-0.5 text-xs text-emerald-700">
                    Passed
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-700">
              <CheckCircle2 className="mr-1 inline h-4 w-4" /> Initial scan
              completed successfully.
            </div>
          </Card>
        </div>
      </main>

      <footer className="flex flex-col justify-between gap-2 border-t bg-white px-5 py-4 text-xs text-slate-500 md:flex-row md:px-8">
        <p>iSave keeps your devices, data, and loved ones protected.</p>
        <p>End-to-end encrypted · Your privacy is our priority</p>
      </footer>
    </AppShell>
  );
}
