'use client';

// R8.3 registration location, web side: the consent control, the capture at registration time and the QR that hands a phone's own GPS
// fix to the mobile app. Registration never depends on any of it: a refusal, a denied permission or an unreachable source only means no
// registration location is recorded, and the page says so. Nothing here estimates, defaults or invents a position.
import React, {useEffect, useState} from 'react';
import QRCode from 'qrcode';
import {liveRequest} from '@/lib/live-api-client';

// Must match services/registration-location.js. If the consent text changes, bump both.
export const REGISTRATION_CONSENT_VERSION = 'drlot-2026-11';
const AGENT = 'http://localhost:4555';

type Fix = {latitude: number; longitude: number; accuracy?: number; capturedAt: string};

function browserFix(): Promise<Fix> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) return reject(new Error('This browser cannot provide a location.'));
    navigator.geolocation.getCurrentPosition(
      position => resolve({
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : undefined,
        capturedAt: new Date(position.timestamp).toISOString(),
      }),
      error => reject(new Error(error.code === 1 ? 'Location permission was not granted in the browser.' : 'The browser could not determine a location.')),
      {enableHighAccuracy: true, timeout: 20000, maximumAge: 0},
    );
  });
}

async function usbFix(serial: string): Promise<Fix> {
  const response = await fetch(`${AGENT}/device-location${serial ? `?serial=${encodeURIComponent(serial)}` : ''}`);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(String(body.error || 'The phone did not provide a recent location fix.'));
  return {latitude: body.latitude, longitude: body.longitude, accuracy: typeof body.accuracy === 'number' ? body.accuracy : undefined, capturedAt: body.capturedAt};
}

/** Records the registration location for a device that has just been saved. Never throws; returns what happened in plain words. */
export async function captureRegistrationLocation(input: {deviceId: string; method: string; usbSerial?: string}): Promise<{recorded: boolean; message: string}> {
  const {deviceId, method} = input;
  if (method === 'manual_entry' || method === 'manual') {
    return {recorded: false, message: 'Manual registrations have no device to read a location from. Scan the QR code with the phone to add its own location.'};
  }
  try {
    let fix: Fix;
    let source: 'BROWSER_GEOLOCATION' | 'DEVICE_USB';
    let apiMethod: 'AUTO_DETECT' | 'USB';
    if (method === 'usb_detected') { fix = await usbFix(input.usbSerial || ''); source = 'DEVICE_USB'; apiMethod = 'USB'; }
    else { fix = await browserFix(); source = 'BROWSER_GEOLOCATION'; apiMethod = 'AUTO_DETECT'; }
    await liveRequest('/devices/registration-location', {
      method: 'POST',
      body: JSON.stringify({deviceId, ...fix, source, method: apiMethod, consent: {granted: true, version: REGISTRATION_CONSENT_VERSION}}),
    });
    return {recorded: true, message: 'Registration location recorded.'};
  } catch (error) {
    const text = error instanceof Error ? error.message : 'unknown error';
    if (/already has a registration location|REGISTRATION_LOCATION_EXISTS/i.test(text)) return {recorded: true, message: 'This device already has a registration location (it is never replaced).'};
    return {recorded: false, message: `Registration location not recorded: ${text} The device itself is registered.`};
  }
}

export function RegistrationLocationConsent({method, checked, onChange}: {method: string; checked: boolean; onChange: (value: boolean) => void}) {
  const source = method === 'usb_detected' ? "the phone's last location fix, read over USB"
    : method === 'manual_entry' || method === 'manual' ? null
      : "this browser's location (the computer or phone you are using now)";
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700">
      <label className="flex items-start gap-2 font-semibold">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={checked && source !== null}
          disabled={source === null}
          onChange={event => onChange(event.target.checked)}
        />
        <span>Record where this device is registered (optional)</span>
      </label>
      <p className="mt-1 pl-6 text-[11px] leading-snug text-slate-500">
        {source === null
          ? 'Manual entry cannot read a location. After registering, scan the QR code with the phone to add its own location.'
          : `Uses ${source}, once, when you register. It is kept with the device (separate from location history) until you delete it or remove the device. You can register without it, and nothing is estimated if no location is available.`}
      </p>
    </div>
  );
}

/**
 * After registering: a QR for the phone's camera. The code inside is one-time, valid for ten minutes, and tied to this device and account. Scanning it opens
 * the iSaveCloud app on a phone that is signed in to the same account; the app asks for consent and records that phone's own GPS fix. The record says it
 * was a paired scan: it proves the account and presence at this screen, not that the scanning phone is this registered device.
 */
export function PhoneLocationQr({deviceId}: {deviceId: string}) {
  const [image, setImage] = useState('');
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [problem, setProblem] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    setImage(''); setProblem('');
    liveRequest<{link: string; expiresAt: string}>('/devices/registration-location/pairing', {method: 'POST', body: JSON.stringify({deviceId})})
      .then(created => QRCode.toDataURL(created.link, {margin: 1, width: 160}).then(url => { if (!cancelled) { setImage(url); setExpiresAt(new Date(created.expiresAt).getTime()); } }))
      .catch(error => {
        if (cancelled) return;
        const text = error instanceof Error ? error.message : '';
        setProblem(/already has a registration location/i.test(text) ? 'This device already has a registration location, so no code is needed.' : 'A pairing code could not be created. Try again in a moment.');
      });
    return () => { cancelled = true; };
  }, [deviceId, attempt]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(timer);
  }, []);

  const expired = expiresAt !== null && now >= expiresAt;
  return (
    <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white p-3 text-xs text-slate-700">
      {image && !expired ? <img src={image} alt="QR code that opens the iSaveCloud app to record this phone's registration location" className="h-24 w-24" /> : null}
      <div className="leading-snug">
        <p>
          <strong>Add the phone's own location.</strong> Scan this QR code with the phone's camera. The iSaveCloud app, signed in to this account, asks for consent and records where the phone is using its own GPS.
          The code works once and expires after ten minutes.
        </p>
        {problem ? <p className="mt-1 text-amber-700">{problem}</p> : null}
        {expired ? <p className="mt-1 text-amber-700">This code has expired.</p> : null}
        {(expired || (problem && !/already has/i.test(problem))) ? (
          <button type="button" className="mt-1 rounded border border-slate-300 px-2 py-0.5 font-semibold" onClick={() => setAttempt(value => value + 1)}>Show a new code</button>
        ) : null}
      </div>
    </div>
  );
}
