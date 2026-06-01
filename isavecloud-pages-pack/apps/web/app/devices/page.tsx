'use client';

import React, {useMemo, useState} from 'react';
import {ProtectedRoute} from '../../components/protected-route';

type Device = {
  id: string;
  name: string;
  platform: 'Android' | 'iOS' | 'Windows' | 'macOS';
  imei: string;
  serial: string;
  status: 'Protected' | 'Lost Mode' | 'Needs Setup';
  lastSeen: string;
  location: string;
};

const initialDevices: Device[] = [
  {id: 'DEV-1001', name: 'Jerry iPhone 15 Pro', platform: 'iOS', imei: '35-209900-176148-3', serial: 'F2LXR8QKQ05N', status: 'Protected', lastSeen: '2 min ago', location: 'Landover Hills, MD'},
  {id: 'DEV-1002', name: 'Samsung Galaxy S24', platform: 'Android', imei: '35-756802-164810-2', serial: 'R5CX91K0M7X', status: 'Protected', lastSeen: '9 min ago', location: 'Bowie, MD'},
  {id: 'DEV-1003', name: 'iPad Air', platform: 'iOS', imei: 'N/A', serial: 'DMQWQ9JHQ16T', status: 'Needs Setup', lastSeen: '2h ago', location: 'Washington, DC'},
];

const emptyDevice: Device = {id: '', name: '', platform: 'Android', imei: '', serial: '', status: 'Needs Setup', lastSeen: 'Just now', location: ''};

export default function DevicesPage(): React.JSX.Element {
  const [devices, setDevices] = useState<Device[]>(initialDevices);
  const [draft, setDraft] = useState<Device>(emptyDevice);
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return devices;
    return devices.filter(device => [device.name, device.platform, device.imei, device.serial, device.status, device.location].some(value => value.toLowerCase().includes(needle)));
  }, [devices, query]);

  function addDevice(): void {
    setMessage('');
    if (!draft.name.trim() || !draft.serial.trim()) {
      setMessage('Device name and serial number are required. IMEI is optional for devices without cellular hardware.');
      return;
    }
    const next: Device = {...draft, id: `DEV-${Math.floor(1000 + Math.random() * 9000)}`, name: draft.name.trim(), serial: draft.serial.trim(), imei: draft.imei.trim() || 'N/A', location: draft.location.trim() || 'Unknown'};
    setDevices(current => [next, ...current]);
    setDraft(emptyDevice);
    setMessage('Device added to the protected inventory.');
  }

  function markLost(id: string): void {
    setDevices(current => current.map(device => device.id === id ? {...device, status: 'Lost Mode'} : device));
  }

  return (
    <ProtectedRoute>
      <main className="min-h-screen bg-slate-950 p-4 text-white md:p-8">
        <div className="mx-auto max-w-7xl space-y-6">
          <header className="rounded-[2rem] border border-white/10 bg-gradient-to-br from-blue-950 to-slate-900 p-6 md:p-8">
            <p className="text-sm font-bold uppercase tracking-[0.2em] text-blue-200">Device Security</p>
            <h1 className="mt-3 text-3xl font-black md:text-5xl">Devices</h1>
            <p className="mt-3 max-w-3xl text-slate-300">Register smartphones, tablets, and computers with IMEI, MEID, ESN, serial data, lost-mode readiness, and recovery evidence.</p>
          </header>

          <section className="grid gap-6 lg:grid-cols-[0.9fr_1.3fr]">
            <form onSubmit={event => {event.preventDefault(); addDevice();}} className="rounded-3xl border border-white/10 bg-white/[0.04] p-5">
              <h2 className="text-xl font-black">Add Device</h2>
              <div className="mt-5 grid gap-4">
                <Input label="Device name" value={draft.name} onChange={value => setDraft(current => ({...current, name: value}))} placeholder="Jerry's iPhone" />
                <div>
                  <label className="mb-2 block text-sm font-bold text-slate-300">Platform</label>
                  <select value={draft.platform} onChange={event => setDraft(current => ({...current, platform: event.target.value as Device['platform']}))} className="w-full rounded-2xl border border-white/10 bg-slate-950 px-4 py-3 text-sm outline-none focus:border-blue-300" aria-label="Platform">
                    <option>Android</option><option>iOS</option><option>Windows</option><option>macOS</option>
                  </select>
                </div>
                <Input label="IMEI / MEID / ESN" value={draft.imei} onChange={value => setDraft(current => ({...current, imei: value}))} placeholder="Optional" />
                <Input label="Serial number" value={draft.serial} onChange={value => setDraft(current => ({...current, serial: value}))} placeholder="Required" />
                <Input label="Last known location" value={draft.location} onChange={value => setDraft(current => ({...current, location: value}))} placeholder="City, State" />
                <button className="rounded-2xl bg-blue-500 px-5 py-3 text-sm font-black text-white hover:bg-blue-400" type="submit">Save Device</button>
                {message ? <p className="rounded-2xl border border-white/10 bg-slate-950 p-3 text-sm text-slate-300">{message}</p> : null}
              </div>
            </form>

            <section className="rounded-3xl border border-white/10 bg-white/[0.04] p-5">
              <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
                <h2 className="text-xl font-black">Registered Devices</h2>
                <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search devices..." className="rounded-2xl border border-white/10 bg-slate-950 px-4 py-3 text-sm outline-none focus:border-blue-300" />
              </div>
              <div className="mt-5 grid gap-4">
                {filtered.map(device => (
                  <article key={device.id} className="rounded-3xl border border-white/10 bg-slate-950/70 p-5">
                    <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-center">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-lg font-black">{device.name}</h3>
                          <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-bold text-slate-300">{device.platform}</span>
                          <span className={`rounded-full px-3 py-1 text-xs font-bold ${device.status === 'Lost Mode' ? 'bg-red-400/10 text-red-200' : device.status === 'Protected' ? 'bg-emerald-400/10 text-emerald-200' : 'bg-amber-400/10 text-amber-200'}`}>{device.status}</span>
                        </div>
                        <p className="mt-2 text-sm text-slate-400">IMEI: {device.imei} • Serial: {device.serial}</p>
                        <p className="mt-1 text-sm text-slate-400">Last seen {device.lastSeen} • {device.location}</p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => markLost(device.id)} className="rounded-xl border border-red-300/30 bg-red-400/10 px-4 py-2 text-sm font-bold text-red-100">Lost Mode</button>
                        <button type="button" className="rounded-xl border border-white/10 bg-white/10 px-4 py-2 text-sm font-bold">Remote Lock</button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </section>
          </section>
        </div>
      </main>
    </ProtectedRoute>
  );
}

function Input({label, value, onChange, placeholder}: {label: string; value: string; onChange: (value: string) => void; placeholder?: string}): React.JSX.Element {
  return <div><label className="mb-2 block text-sm font-bold text-slate-300">{label}</label><input value={value} onChange={event => onChange(event.target.value)} placeholder={placeholder} className="w-full rounded-2xl border border-white/10 bg-slate-950 px-4 py-3 text-sm outline-none focus:border-blue-300" /></div>;
}
