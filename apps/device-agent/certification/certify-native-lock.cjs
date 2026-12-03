#!/usr/bin/env node
'use strict';
/**
 * Native lock certification on ONE explicitly named device. It checks the operating system's own state from the host, independently of what the agent reports:
 *   node certify-native-lock.cjs --serial <adb serial> [--install] [--allow-physical --i-confirm-device-consent]
 * Environment: ANDROID_HOME, CERT_TEST_PIN (the test PIN of the device; it is used to unlock the device before the test and to prove the credential is unchanged
 * afterwards; the harness sets it on an emulator only when none exists and never changes or clears an existing one).
 * The agent must already be the Device Owner (adb shell dpm set-device-owner com.isavecloud.agent/.DeviceAdminReceiverImpl, on a device with no accounts).
 * An emulator result is not physical-device certification. Evidence goes to ./evidence/ with secrets removed.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { sanitize, check } = require('./lib.cjs');

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const option = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
const fail = (m) => { console.error(m); process.exit(2); };
const serial = option('serial') || fail('--serial is required');
const pin = process.env.CERT_TEST_PIN || ''; // optional on a physical device: without it, the owner proves the credential by unlocking by hand
const androidHome = process.env.ANDROID_HOME || fail('ANDROID_HOME is not set');
const adb = path.join(androidHome, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
const sh = (...a) => execFileSync(adb, ['-s', serial, 'shell', ...a], { encoding: 'utf8' }).replace(/\r/g, '').trim();
const host = (...a) => execFileSync(adb, ['-s', serial, ...a], { encoding: 'utf8' }).replace(/\r/g, '').trim();
const results = [];
const record = (name, ok, detail) => { results.push(check(name, ok, detail)); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? ` — ${detail}` : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Whether a lock credential is set. Newer Android answers get-disabled directly; Android 10 refuses the command without the credential, which itself means one is set.
const credentialSet = () => {
  let out;
  // stdout and stderr together: Android 10 writes its refusal to stderr with exit status 0.
  const r = require('child_process').spawnSync(adb, ['-s', serial, 'shell', 'locksettings', 'get-disabled'], { encoding: 'utf8' });
  out = `${r.stdout || ''}\n${r.stderr || ''}`.replace(/\r/g, '');
  if (/Credential can't be null or empty/.test(out)) return true;
  return out.trim().split(/\r?\n/).pop() === 'false';
};
// Android 13+ prints isKeyguardShowing in `dumpsys window`; Android 10 prints the keyguard state monitor (mIsShowing) under `dumpsys window policy`.
const keyguardShowing = () => {
  const policy = sh('dumpsys', 'window', 'policy');
  if (/isKeyguardShowing=(true|false)/.test(policy)) return /isKeyguardShowing=true/.test(policy);
  if (/mIsShowing=(true|false)/.test(policy)) return /mIsShowing=true/.test(policy);
  return /isKeyguardShowing=true/.test(sh('dumpsys', 'window'));
};

(async () => {
  const emulator = serial.startsWith('emulator-') || sh('getprop', 'ro.kernel.qemu') === '1';
  if (!emulator && !(flag('allow-physical') && flag('i-confirm-device-consent'))) fail(`${serial} is a physical device. Pass --allow-physical --i-confirm-device-consent only with physical access and the owner's consent.`);
  record('target device', true, `${sh('getprop', 'ro.product.model')}, Android ${sh('getprop', 'ro.build.version.release')}, ${emulator ? 'EMULATOR (not physical-device certification)' : 'PHYSICAL'}`);

  if (flag('install')) {
    const out = path.resolve(__dirname, '../android/app/build/outputs/apk');
    host('install', '-r', path.join(out, 'debug/app-debug.apk')); host('install', '-r', path.join(out, 'androidTest/debug/app-debug-androidTest.apk'));
  }
  const policy = sh('dumpsys', 'device_policy');
  record('the agent is the Device Owner', /Device Owner:[\s\S]{0,200}package=com\.isavecloud\.agent/.test(policy) || /Device Owner:[\s\S]{0,200}com\.isavecloud\.agent/.test(policy));

  // A secure credential must exist. On an emulator with none the harness sets the test PIN; it never changes an existing credential.
  if (!pin && emulator) fail('CERT_TEST_PIN is required on an emulator');
  let setIt = false;
  if (!credentialSet()) { if (!emulator) fail('The device has no screen-lock credential. Set one yourself first; the harness only sets a PIN on an emulator.'); sh('locksettings', 'set-pin', pin); setIt = true; }
  if (pin) record('the test PIN is the device credential', /verified successfully/i.test(sh('locksettings', 'verify', '--old', pin)), setIt ? 'set by the harness (emulator only)' : 'already set');
  else console.log('INFO  no PIN given: the secure credential is checked by Android (deviceSecure) and the owner proves it is unchanged by unlocking by hand at the end');

  // Start unlocked so the transition is observable. Typing into the keyguard over adb does not reach it on this headless emulator, so on an EMULATOR
  // the harness re-unlocks by clearing and re-setting its own test PIN while nothing is being measured. On a physical device the owner unlocks by hand;
  // the harness never touches a physical device's credential.
  const unlockEmulator = async () => {
    sh('locksettings', 'clear', '--old', pin); sh('input', 'keyevent', 'KEYCODE_WAKEUP'); await sleep(2000); sh('wm', 'dismiss-keyguard');
    for (let i = 0; i < 20 && keyguardShowing(); i += 1) await sleep(500);
    sh('locksettings', 'set-pin', pin); await sleep(1000);
  };
  if (keyguardShowing()) {
    if (!emulator) fail('Unlock the device by hand, then run again.');
    await unlockEmulator();
  }
  record('the device starts unlocked (keyguard not showing)', !keyguardShowing());

  sh('run-as', 'com.isavecloud.agent', 'rm', '-f', 'files/lock-evidence.json');
  const instrument = sh('am', 'instrument', '-w', '-r', '-e', 'class', 'com.isavecloud.agent.NativeLockInstrumentedTest', 'com.isavecloud.agent.test/androidx.test.runner.AndroidJUnitRunner');
  const code = (instrument.match(/INSTRUMENTATION_STATUS_CODE: (-?\d+)/g) || []).map((l) => Number(l.split(': ')[1]));
  record('the agent test ran and passed (not skipped)', code.includes(0) && !code.includes(-4) && !code.includes(-2) && /OK \(1 test\)/.test(instrument), `status codes ${code.join(',')}`);

  await sleep(1500);
  record('Android itself reports the keyguard showing (independent of the agent)', keyguardShowing());
  const wake = (sh('dumpsys', 'power').match(/mWakefulness=(\w+)/) || [])[1];
  record('the screen is off or locked after lockNow()', wake !== 'Awake' || keyguardShowing(), `wakefulness ${wake}`);

  let evidence = {};
  try { evidence = JSON.parse(sh('run-as', 'com.isavecloud.agent', 'cat', 'files/lock-evidence.json')); } catch { /* reported below */ }
  record('the agent evidence names lockNow, Device Owner, a secure credential and a locked device',
    evidence.method === 'DevicePolicyManager.lockNow' && evidence.managementMode === 'DEVICE_OWNER' && evidence.adminActive === true && evidence.deviceSecure === true && evidence.deviceLockedAfter === true,
    JSON.stringify({ ...evidence, observedAt: undefined }));

  if (pin) record('the existing credential is unchanged (the same PIN still verifies)', /verified successfully/i.test(sh('locksettings', 'verify', '--old', pin)));
  else {
    console.log('ACTION  Unlock the phone now with your usual PIN (waiting up to 3 minutes)...');
    let unlocked = false;
    for (let i = 0; i < 180 && !unlocked; i += 1) { await sleep(1000); unlocked = !keyguardShowing(); }
    record('the owner unlocked the phone with the existing credential (it was not changed)', unlocked && credentialSet());
  }

  // Leave the device usable again (after every measurement above). Emulator only; a physical device is left locked for its owner.
  if (emulator) { await unlockEmulator(); record('cleanup: emulator unlocked again and its test PIN restored (not part of the lock verification)', !keyguardShowing() && /verified successfully/i.test(sh('locksettings', 'verify', '--old', pin))); }

  const dir = path.join(__dirname, 'evidence'); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-native-lock-${emulator ? 'emulator' : 'physical'}.json`);
  fs.writeFileSync(file, sanitize(JSON.stringify({ at: new Date().toISOString(), serial: emulator ? serial : '<redacted>', emulator, results }, null, 2)));
  const failed = results.filter((r) => !r.ok);
  console.log(`\nEvidence: ${file}\n${failed.length ? `${failed.length} check(s) FAILED` : 'All checks passed'}`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(sanitize(e.message)); process.exit(1); });
