'use client';

import {useId} from 'react';
import {DAYS} from './workflow-types';
import type {DeviceOption, Item, Schedule, Step, TriggerSettings} from './workflow-types';

const field = 'w-full rounded-lg border border-[#31516d] bg-[#04101e] px-3 py-1.5 text-sm text-slate-100 disabled:opacity-60';
const label = 'block text-xs text-slate-300';
const heading = 'text-[10px] font-bold uppercase tracking-wider text-slate-400';

/**
 * Everything a person can set on one trigger: when it fires, which registered devices it covers, how often and in which time window.
 * Used by the Triggers tab and by the Workflow Builder, so both edit the same trigger settings.
 */
export function TriggerConfig({item, trigger, schedule, devices, devicesError, disabled, part = 'all', onTrigger, onSchedule}: {
  item: Item; trigger: Step; schedule?: Schedule; devices: DeviceOption[] | null; devicesError?: string; disabled?: boolean;
  /** 'when' shows only when it occurs; 'limits' shows only device, frequency and time window; 'all' shows everything. */
  part?: 'all' | 'when' | 'limits';
  onTrigger: (next: Step) => void; onSchedule: (next: Schedule) => void;
}): React.JSX.Element {
  const id = useId();
  const settings: TriggerSettings = trigger.settings ?? {};
  const setSettings = (patch: Partial<TriggerSettings>) => {
    const next = {...settings, ...patch};
    for (const key of Object.keys(next) as Array<keyof TriggerSettings>) if (next[key] === undefined) delete next[key];
    onTrigger({...trigger, settings: Object.keys(next).length ? next : undefined});
  };
  const isSchedule = trigger.type === 'SCHEDULE';
  const chosen = settings.devices ?? null;
  const toggleDevice = (deviceId: string, on: boolean) => {
    const current = chosen ?? [];
    const next = on ? [...current, deviceId] : current.filter(entry => entry !== deviceId);
    setSettings({devices: next});
  };

  return (
    <div className="space-y-3">
      {part !== 'limits' ? (
      <section className="space-y-1">
        <h4 className={heading}>When it occurs</h4>
        {isSchedule ? (
          <div className="space-y-2">
            <label className={label}>Repeat
              <select className={field} disabled={disabled} value={schedule?.mode ?? 'daily'} onChange={event => onSchedule({...(schedule ?? {time: '02:00'}), mode: event.target.value as 'daily' | 'weekly', weekday: event.target.value === 'weekly' ? schedule?.weekday ?? 1 : undefined})}>
                <option value="daily">Every day</option><option value="weekly">Every week</option>
              </select>
            </label>
            {schedule?.mode === 'weekly' ? (
              <label className={label}>Day
                <select className={field} disabled={disabled} value={schedule.weekday ?? 1} onChange={event => onSchedule({...schedule, weekday: Number(event.target.value)})}>{DAYS.map((day, index) => <option key={day} value={index}>{day}</option>)}</select>
              </label>
            ) : null}
            <label className={label}>Time
              <input type="time" className={field} disabled={disabled} value={schedule?.time ?? '02:00'} onChange={event => onSchedule({...(schedule ?? {mode: 'daily'}), time: event.target.value})} />
            </label>
          </div>
        ) : <p className="text-xs text-slate-300">As soon as it happens: {item.hint}</p>}
        {item.params ? Object.entries(item.params).map(([key, rule]) => (
          <label key={key} className={label}>{rule.label} ({rule.min}–{rule.max})
            <input type="number" className={field} min={rule.min} max={rule.max} disabled={disabled} value={trigger.params?.[key] ?? rule.default}
              onChange={event => onTrigger({...trigger, params: {...trigger.params, [key]: Number(event.target.value)}})} />
          </label>
        )) : null}
      </section>
      ) : null}

      {part !== 'when' && item.deviceScoped ? (
        <section className="space-y-1" aria-labelledby={`${id}-devices`}>
          <h4 id={`${id}-devices`} className={heading}>Which device</h4>
          <label className="flex items-center gap-2 text-sm"><input type="radio" name={`${id}-scope`} disabled={disabled} checked={!chosen} onChange={() => setSettings({devices: undefined})} /> All my registered devices</label>
          <label className="flex items-center gap-2 text-sm"><input type="radio" name={`${id}-scope`} disabled={disabled || !devices?.length} checked={Boolean(chosen)} onChange={() => setSettings({devices: devices?.[0] ? [devices[0].id] : undefined})} /> Only the devices I choose</label>
          {devicesError ? <p role="alert" className="text-xs text-rose-300">{devicesError}</p>
            : devices === null ? <p className="text-xs text-slate-400">Loading your devices…</p>
            : devices.length === 0 ? <p className="text-xs text-slate-400">No devices are registered to your account yet.</p>
            : chosen ? (
              <ul className="space-y-1 pl-6">
                {devices.map(device => (
                  <li key={device.id}><label className="flex items-center gap-2 text-xs"><input type="checkbox" disabled={disabled} checked={chosen.includes(device.id)} onChange={event => toggleDevice(device.id, event.target.checked)} /> {device.name}{device.type ? <span className="text-slate-500"> · {device.type}</span> : null}</label></li>
                ))}
                {chosen.length === 0 ? <li className="text-xs text-amber-300">Choose at least one device.</li> : null}
              </ul>
            ) : null}
        </section>
      ) : null}

      {part !== 'when' && !isSchedule ? (
        <>
          <section className="space-y-1">
            <h4 className={heading}>Frequency</h4>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name={`${id}-freq`} disabled={disabled} checked={!settings.frequency} onChange={() => setSettings({frequency: undefined})} /> Every time it happens</label>
            <label className="flex flex-wrap items-center gap-2 text-sm"><input type="radio" name={`${id}-freq`} disabled={disabled} checked={Boolean(settings.frequency)} onChange={() => setSettings({frequency: {mode: 'once_per', hours: 24}})} /> At most once every
              <input type="number" aria-label="Hours between runs" className="w-16 rounded-lg border border-[#31516d] bg-[#04101e] px-2 py-1 text-sm disabled:opacity-60" min={1} max={168} disabled={disabled || !settings.frequency} value={settings.frequency?.hours ?? 24} onChange={event => setSettings({frequency: {mode: 'once_per', hours: Number(event.target.value)}})} /> hours</label>
          </section>
          <section className="space-y-1">
            <h4 className={heading}>Time window</h4>
            <label className="flex items-center gap-2 text-sm"><input type="radio" name={`${id}-win`} disabled={disabled} checked={!settings.window} onChange={() => setSettings({window: undefined})} /> Any time</label>
            <label className="flex flex-wrap items-center gap-2 text-sm"><input type="radio" name={`${id}-win`} disabled={disabled} checked={Boolean(settings.window)} onChange={() => setSettings({window: {from: '22:00', to: '06:00'}})} /> Only between
              <input type="time" aria-label="Window start" className="rounded-lg border border-[#31516d] bg-[#04101e] px-2 py-1 text-sm disabled:opacity-60" disabled={disabled || !settings.window} value={settings.window?.from ?? '22:00'} onChange={event => setSettings({window: {from: event.target.value, to: settings.window?.to ?? '06:00'}})} /> and
              <input type="time" aria-label="Window end" className="rounded-lg border border-[#31516d] bg-[#04101e] px-2 py-1 text-sm disabled:opacity-60" disabled={disabled || !settings.window} value={settings.window?.to ?? '06:00'} onChange={event => setSettings({window: {from: settings.window?.from ?? '22:00', to: event.target.value}})} /></label>
          </section>
        </>
      ) : null}
    </div>
  );
}
