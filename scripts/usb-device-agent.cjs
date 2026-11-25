#!/usr/bin/env node
'use strict';
/**
 * iSaveCloud local USB device agent.
 *
 * The "Detect phone by USB" option on the web registration page asks http://localhost:4555/device-detect for the phone that is plugged into
 * this computer. This agent answers that request by reading the device's own properties over adb (USB debugging must be on and this computer
 * authorized on the phone).
 *
 * Safety:
 *  - listens on 127.0.0.1 only, GET only, no shell: adb is run with fixed arguments (the serial is validated first)
 *  - CORS is limited to the iSaveCloud web app origins below, so other websites cannot read your device list
 *  - it only READS properties. It never installs anything, changes settings or reads personal data
 *  - it reports only what the device really exposes. Anything it cannot read stays empty, and the page asks you to fill it in (the IMEI of a
 *    modern Android phone is not readable over adb without root, so it is normally left blank on purpose; nothing is guessed)
 *
 * Usage:  node scripts/usb-device-agent.cjs        (env: USB_AGENT_PORT, USB_AGENT_ORIGINS, ADB_PATH)
 *         GET /device-detect            the first authorized device (or ?serial=<adb serial> to choose)
 *         GET /devices                  every authorized device, to choose from
 */
const http = require('http');
const {execFile} = require('child_process');

const PORT = Number(process.env.USB_AGENT_PORT || 4555);
const ADB = process.env.ADB_PATH || 'adb';
const ORIGINS = new Set((process.env.USB_AGENT_ORIGINS || 'http://localhost:3810,http://127.0.0.1:3810').split(',').map(value => value.trim()).filter(Boolean));
const SERIAL = /^[A-Za-z0-9._:-]{3,64}$/;

function adb(args, timeout = 8000) {
  return new Promise((resolve, reject) => {
    execFile(ADB, args, {timeout, windowsHide: true, maxBuffer: 1 << 20}, (error, stdout) => (error ? reject(error) : resolve(String(stdout))));
  });
}
const shell = (serial, ...command) => adb(['-s', serial, 'shell', ...command]).then(text => text.replace(/\r/g, '').trim()).catch(() => '');
const prop = (serial, name) => shell(serial, 'getprop', name);

async function listDevices() {
  const text = await adb(['devices', '-l']);
  return text.split('\n').slice(1).map(line => line.trim()).filter(Boolean).map(line => {
    const [serial, state, ...rest] = line.split(/\s+/);
    return {serial, state, model: (rest.find(item => item.startsWith('model:')) || '').slice(6).replace(/_/g, ' ')};
  });
}

// Marketing storage sizes: the data partition is smaller than the advertised capacity, so round up to the size on the box.
function storageLabel(kilobytes) {
  const gib = kilobytes / 1024 / 1024;
  if (!Number.isFinite(gib) || gib <= 0) return '';
  const sizes = [16, 32, 64, 128, 256, 512, 1024];
  const advertised = sizes.find(size => gib <= size * 0.97) || Math.round(gib);
  return advertised >= 1024 ? `${advertised / 1024} TB` : `${advertised} GB`;
}

// 15-digit IMEI with a valid Luhn check digit, or ''. Never returns a guess.
function luhn(value) {
  let sum = 0;
  for (let i = 0; i < 15; i += 1) {
    let digit = Number(value[14 - i]);
    if (i % 2 === 1) { digit *= 2; if (digit > 9) digit -= 9; }
    sum += digit;
  }
  return sum % 10 === 0;
}
async function readImei(serial) {
  const text = await shell(serial, 'service', 'call', 'iphonesubinfo', '1');
  const chars = [...text.matchAll(/'([^']*)'/g)].map(match => match[1]).join('').replace(/[^0-9]/g, '');
  const candidate = chars.slice(0, 15);
  return /^\d{15}$/.test(candidate) && luhn(candidate) ? candidate : '';
}

const BRANDS = {lge: 'LG', samsung: 'Samsung', google: 'Google', motorola: 'Motorola', oneplus: 'OnePlus', xiaomi: 'Xiaomi', huawei: 'Huawei', sony: 'Sony', nokia: 'Nokia', oppo: 'OPPO', vivo: 'vivo', tcl: 'TCL', zte: 'ZTE'};
const niceBrand = value => BRANDS[String(value).toLowerCase()] || (value ? value.charAt(0).toUpperCase() + value.slice(1) : '');

// One getprop call returns every property; reading them one at a time over a busy USB link was unreliable.
async function allProps(serial) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const text = await shell(serial, 'getprop');
    const props = {};
    for (const match of text.matchAll(/^\[([^\]]+)\]: \[([^\]]*)\]$/gm)) props[match[1]] = match[2];
    if (props['ro.product.model'] || props['ro.product.brand']) return props;
  }
  return {};
}

async function describe(serial) {
  const props = await allProps(serial);
  const df = await shell(serial, 'df', '-k', '/data');
  const total = Number((df.split('\n')[1] || '').trim().split(/\s+/)[1]);
  const pick = (...names) => names.map(name => props[name]).find(Boolean) || '';
  const brandName = niceBrand(pick('ro.product.brand', 'ro.product.manufacturer'));
  const modelNumber = pick('ro.product.model');
  const modelName = pick('ro.product.marketname', 'ro.product.vendor.marketname') || modelNumber;
  const release = pick('ro.build.version.release');
  return {
    brand: brandName,
    model: modelName,
    modelNumber,
    deviceName: [brandName, modelName].filter(Boolean).join(' '),
    deviceType: 'phone',
    osFamily: 'Android',
    osVersion: release ? `Android ${release}` : 'Android',
    serial: pick('ro.serialno', 'ro.boot.serialno') || serial,
    imei: await readImei(serial),
    storageCapacity: storageLabel(total),
    source: 'usb-adb',
    adbSerial: serial,
  };
}

// ---- last location fix (R8.3 registration location) -------------------------------------------------------------------------------
// Reads the phone's own most recent fix from `dumpsys location`. The fix's `et=` is elapsed time since boot, so its age is the phone's
// uptime minus that. A fix older than MAX_FIX_AGE_MS is refused: it would not be "where the phone is now". Nothing is estimated.
const MAX_FIX_AGE_MS = 9 * 60 * 1000;
function parseElapsed(text) {
  const match = /^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?(?:(\d+)ms)?$/.exec(text);
  if (!match) return NaN;
  const [, d = 0, h = 0, m = 0, sec = 0, ms = 0] = match;
  return ((Number(d) * 24 + Number(h)) * 60 + Number(m)) * 60000 + Number(sec) * 1000 + Number(ms);
}
async function lastFix(serial) {
  const dump = await shell(serial, 'dumpsys', 'location');
  const uptime = await shell(serial, 'cat', '/proc/uptime');
  const uptimeMs = parseFloat(uptime.split(' ')[0]) * 1000;
  if (!Number.isFinite(uptimeMs)) return {error: 'Could not read the phone clock.'};
  let best = null;
  for (const match of dump.matchAll(/Location\[(\w+) (-?\d+\.\d+),(-?\d+\.\d+) hAcc=([\d.]+) et=\+([0-9dhms]+)/g)) {
    const ageMs = uptimeMs - parseElapsed(match[5]);
    const lat = Number(match[2]); const lng = Number(match[3]);
    if (!Number.isFinite(ageMs) || ageMs < -5000 || Math.abs(lat) > 90 || Math.abs(lng) > 180) continue;
    if (!best || ageMs < best.ageMs) best = {ageMs: Math.max(0, ageMs), provider: match[1], latitude: lat, longitude: lng, accuracy: Number(match[4])};
  }
  if (!best) return {error: 'The phone has no location fix. Turn on Location and open a map app, then try again.'};
  if (best.ageMs > MAX_FIX_AGE_MS) {
    const minutes = Math.round(best.ageMs / 60000);
    const age = minutes >= 120 ? `${Math.round(minutes / 60)} hours` : `${minutes} minutes`;
    return {error: `The phone's last location fix is ${age} old. Open a map app on the phone to get a fresh fix, then try again.`, ageMs: best.ageMs};
  }
  return {fix: {latitude: best.latitude, longitude: best.longitude, accuracy: Number.isFinite(best.accuracy) ? best.accuracy : undefined, capturedAt: new Date(Date.now() - best.ageMs).toISOString(), provider: best.provider, source: 'DEVICE_USB'}};
}

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  res.setHeader('Cache-Control', 'no-store');
  const send = (status, body) => { res.writeHead(status, {'Content-Type': 'application/json'}); res.end(JSON.stringify(body)); };
  if (req.method === 'OPTIONS') { res.writeHead(204, {'Access-Control-Allow-Methods': 'GET', 'Access-Control-Allow-Headers': 'content-type'}); return res.end(); }
  if (req.method !== 'GET') return send(405, {error: 'GET only'});
  if (origin && !ORIGINS.has(origin)) return send(403, {error: 'Origin not allowed'});
  const url = new URL(req.url, 'http://localhost');
  try {
    const devices = (await listDevices());
    const ready = devices.filter(device => device.state === 'device');
    if (url.pathname === '/devices') return send(200, {devices});
    if (url.pathname !== '/device-detect' && url.pathname !== '/device-location') return send(404, {error: 'Not found'});
    if (!ready.length) return send(404, {error: devices.length ? `Device is ${devices[0].state}. Unlock the phone and accept the USB debugging prompt.` : 'No phone detected. Connect by USB and turn on USB debugging.'});
    const wanted = url.searchParams.get('serial') || process.env.USB_AGENT_SERIAL || '';
    if (wanted && !SERIAL.test(wanted)) return send(400, {error: 'Invalid serial'});
    const chosen = wanted ? ready.find(device => device.serial === wanted) : ready[0];
    if (!chosen) return send(404, {error: 'That device is not connected'});
    if (url.pathname === '/device-location') {
      const result = await lastFix(chosen.serial);
      return result.fix ? send(200, result.fix) : send(409, {error: result.error, ageMs: result.ageMs});
    }
    return send(200, {...(await describe(chosen.serial)), devices: ready.map(device => ({serial: device.serial, model: device.model}))});
  } catch (error) {
    return send(503, {error: /ENOENT/.test(String(error.message)) ? 'adb was not found. Install Android platform-tools or set ADB_PATH.' : 'Could not read the device.'});
  }
});
server.listen(PORT, '127.0.0.1', () => console.log(`iSaveCloud USB device agent on http://127.0.0.1:${PORT} (allowed origins: ${[...ORIGINS].join(', ')})`));
