'use client';

import React, {useState} from 'react';
import {
  AlertTriangle,
  Bell,
  CalendarClock,
  Fingerprint,
  KeyRound,
  Loader2,
  Lock,
  MessageSquare,
  Phone,
  ShieldAlert,
  Smartphone,
  Usb,
  X,
} from 'lucide-react';

import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {deviceLockApi} from '../services/device-lock.api';

export function LockDeviceMenu({
  deviceId,
  deviceName,
  open,
  onOpenChange,
  onLocked,
}: {
  deviceId: string;
  deviceName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onLocked?: () => void;
}) {
  const [loading, setLoading] = useState(false);

  const [requirePin, setRequirePin] = useState(true);
  const [disableBiometricBypass, setDisableBiometricBypass] = useState(false);
  const [recoveryMessage, setRecoveryMessage] = useState(
    'This device has been locked by its owner. Please contact the number shown.',
  );
  const [callbackNumber, setCallbackNumber] = useState('');
  const [enableSirenAfterLock, setEnableSirenAfterLock] = useState(false);
  const [evidenceModeEnabled, setEvidenceModeEnabled] = useState(false);
  const [disableUsbDebugging, setDisableUsbDebugging] = useState(true);
  const [triggerLostMode, setTriggerLostMode] = useState(false);
  const [preventAgentLogout, setPreventAgentLogout] = useState(true);
  const [autoLockAt, setAutoLockAt] = useState('');

  if (!open) {
    return null;
  }

  async function lockNow() {
    setLoading(true);

    try {
      await deviceLockApi.lockNow(deviceId, {
        requirePin,
        disableBiometricBypass,
        recoveryMessage,
        callbackNumber,
        enableSirenAfterLock,
        evidenceModeEnabled,
        disableUsbDebugging,
        triggerLostMode,
        preventAgentLogout,
      });

      onLocked?.();
      onOpenChange(false);
    } finally {
      setLoading(false);
    }
  }

  async function scheduleAutoLock() {
    if (!autoLockAt) {
      return;
    }

    setLoading(true);

    try {
      await deviceLockApi.lockNow(deviceId, {
        requirePin,
        disableBiometricBypass,
        recoveryMessage,
        callbackNumber,
        enableSirenAfterLock,
        evidenceModeEnabled,
        disableUsbDebugging,
        triggerLostMode,
        preventAgentLogout,
        autoLockAt: new Date(autoLockAt).toISOString(),
      });

      onLocked?.();
      onOpenChange(false);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/60 p-6 backdrop-blur-sm">
      <div className="mx-auto max-w-5xl overflow-hidden rounded-3xl border border-slate-800 bg-[#071426] text-white shadow-2xl">
        <header className="flex items-center justify-between border-b border-slate-800 p-6">
          <div>
            <p className="text-sm tracking-[0.3em] text-cyan-300">
              REMOTE LOCK
            </p>
            <h2 className="mt-1 text-3xl font-black">{deviceName}</h2>
            <p className="text-slate-400">
              Secure this device immediately or schedule automatic lock.
            </p>
          </div>

          <Button
            size="icon"
            variant="outline"
            className="border-slate-700 bg-slate-900"
            onClick={() => onOpenChange(false)}>
            <X className="h-5 w-5" />
          </Button>
        </header>

        <div className="grid grid-cols-12 gap-0">
          <main className="col-span-8 space-y-5 p-6">
            <div className="rounded-2xl border border-red-900/50 bg-red-950/30 p-5">
              <div className="flex gap-3">
                <AlertTriangle className="h-6 w-6 text-red-300" />
                <div>
                  <h3 className="font-bold text-red-200">
                    High-security action
                  </h3>
                  <p className="mt-1 text-sm text-red-100/80">
                    Lock commands are recorded in audit history and require
                    device-agent or MDM enrollment to enforce on the device.
                  </p>
                </div>
              </div>
            </div>

            <section className="grid grid-cols-2 gap-4">
              <ToggleCard
                icon={KeyRound}
                title="Require PIN/passcode"
                text="Require strong authentication after lock."
                checked={requirePin}
                onChange={setRequirePin}
              />

              <ToggleCard
                icon={Fingerprint}
                title="Disable biometric bypass"
                text="Force PIN/passcode instead of biometric unlock where supported."
                checked={disableBiometricBypass}
                onChange={setDisableBiometricBypass}
              />

              <ToggleCard
                icon={Bell}
                title="Enable siren after lock"
                text="Play a loud sound after device is locked."
                checked={enableSirenAfterLock}
                onChange={setEnableSirenAfterLock}
              />

              <ToggleCard
                icon={ShieldAlert}
                title="Consent-based evidence mode"
                text="Log consent-based telemetry such as heartbeats, IP/network and tamper signals."
                checked={evidenceModeEnabled}
                onChange={setEvidenceModeEnabled}
              />

              <ToggleCard
                icon={Usb}
                title="Disable USB debugging"
                text="Android enterprise/device-owner control where supported."
                checked={disableUsbDebugging}
                onChange={setDisableUsbDebugging}
              />

              <ToggleCard
                icon={Smartphone}
                title="Prevent agent logout"
                text="Prevents local logout/removal attempts where supported."
                checked={preventAgentLogout}
                onChange={setPreventAgentLogout}
              />

              <ToggleCard
                icon={Lock}
                title="Trigger Lost Mode"
                text="Escalate this lock into the recovery workflow."
                checked={triggerLostMode}
                onChange={setTriggerLostMode}
              />
            </section>

            <section className="grid grid-cols-2 gap-4">
              <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
                <label className="mb-2 flex items-center gap-2 text-sm font-semibold">
                  <MessageSquare className="h-4 w-4 text-cyan-300" />
                  Recovery message
                </label>
                <textarea
                  title="Recovery message"
                  placeholder="Message shown on the locked device screen"
                  value={recoveryMessage}
                  onChange={e => setRecoveryMessage(e.target.value)}
                  className="min-h-28 w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-sm outline-none placeholder:text-slate-500"
                />
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
                <label className="mb-2 flex items-center gap-2 text-sm font-semibold">
                  <Phone className="h-4 w-4 text-cyan-300" />
                  Callback number
                </label>
                <input
                  value={callbackNumber}
                  onChange={e => setCallbackNumber(e.target.value)}
                  placeholder="+1 555-123-4567"
                  className="h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm outline-none placeholder:text-slate-500"
                />

                <label className="mb-2 mt-5 flex items-center gap-2 text-sm font-semibold">
                  <CalendarClock className="h-4 w-4 text-cyan-300" />
                  Schedule auto-lock
                </label>
                <input
                  type="datetime-local"
                  title="Schedule auto-lock"
                  value={autoLockAt}
                  onChange={e => setAutoLockAt(e.target.value)}
                  className="h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm outline-none"
                />
              </div>
            </section>
          </main>

          <aside className="col-span-4 border-l border-slate-800 p-6">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
              <h3 className="text-lg font-bold">Lock Summary</h3>

              <div className="mt-4 space-y-3 text-sm">
                <Summary
                  label="PIN required"
                  value={requirePin ? 'Yes' : 'No'}
                />
                <Summary
                  label="Biometric bypass disabled"
                  value={disableBiometricBypass ? 'Yes' : 'No'}
                />
                <Summary
                  label="Siren after lock"
                  value={enableSirenAfterLock ? 'Enabled' : 'Disabled'}
                />
                <Summary
                  label="Evidence mode"
                  value={evidenceModeEnabled ? 'Enabled' : 'Disabled'}
                />
                <Summary
                  label="USB debugging"
                  value={disableUsbDebugging ? 'Disable' : 'No change'}
                />
                <Summary
                  label="Lost Mode"
                  value={triggerLostMode ? 'Will trigger' : 'No'}
                />
              </div>

              <Badge className="mt-5 bg-emerald-950 text-emerald-300">
                Audit logged
              </Badge>
            </div>

            <div className="mt-5 space-y-3">
              <Button
                disabled={loading}
                onClick={lockNow}
                className="h-12 w-full bg-red-600 hover:bg-red-500">
                {loading ? (
                  <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                ) : (
                  <Lock className="mr-2 h-5 w-5" />
                )}
                Instant Lock Now
              </Button>

              <Button
                disabled={loading || !autoLockAt}
                onClick={scheduleAutoLock}
                variant="outline"
                className="h-12 w-full border-slate-700 bg-slate-900">
                <CalendarClock className="mr-2 h-5 w-5" />
                Schedule Auto-Lock
              </Button>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

function ToggleCard({
  icon: Icon,
  title,
  text,
  checked,
  onChange,
}: {
  icon: React.ElementType;
  title: string;
  text: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className={[
        'rounded-2xl border p-4 text-left transition',
        checked
          ? 'border-cyan-500/50 bg-cyan-500/10'
          : 'border-slate-800 bg-slate-900/70',
      ].join(' ')}>
      <div className="flex items-start gap-3">
        <Icon
          className={
            checked ? 'h-5 w-5 text-cyan-300' : 'h-5 w-5 text-slate-400'
          }
        />
        <div>
          <p className="font-semibold">{title}</p>
          <p className="mt-1 text-sm text-slate-400">{text}</p>
        </div>
      </div>
    </button>
  );
}

function Summary({label, value}: {label: string; value: string}) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-slate-400">{label}</span>
      <span className="text-right text-slate-100">{value}</span>
    </div>
  );
}
