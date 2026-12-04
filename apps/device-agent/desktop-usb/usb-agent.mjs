#!/usr/bin/env node
/**
 * iSaveCloud USB agent: lets the registration page ("Detect phone by USB") notice a phone plugged into THIS computer and fill in its details.
 *
 *   node apps/device-agent/desktop-usb/usb-agent.mjs        (or: npm run usb-agent)
 *
 * Needs Android platform-tools (`adb`) on the PATH, or ADB_PATH, or ANDROID_HOME/ANDROID_SDK_ROOT. The phone needs USB debugging on and this computer authorised.
 *
 * What it does and does not do:
 *  - It only READS device properties (model, brand, OS, serial, storage size, and the IMEI where Android lets the computer read it). It installs nothing, copies no files and changes nothing.
 *  - It listens on 127.0.0.1 only, answers only the iSaveCloud web page's origin, and checks the Host header (so a hostile web page cannot reach it, including through DNS rebinding).
 *  - Nothing is stored. Each answer is built from the phone at request time.
 *  - The IMEI is readable over USB on Android 10 and older on most phones; newer Android hides it from the computer, and the page then asks the owner to type it (dial *#06#).
 *
 * Endpoints: GET /health, GET /devices, GET /device-detect[?serial=...]
 */
import {execFile} from 'node:child_process';
import {existsSync} from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

export const PORT = Number(process.env.USB_AGENT_PORT || 4555);
const ALLOWED_ORIGINS = new Set(['http://localhost:3810', 'http://127.0.0.1:3810', ...String(process.env.USB_AGENT_ORIGINS || '').split(',').map((item) => item.trim()).filter(Boolean)]);
const SERIAL = /^[A-Za-z0-9._:-]{4,64}$/;
const STANDARD_GB = [8, 16, 32, 64, 128, 256, 512, 1024, 2048];
const BRANDS = {lge: 'LG', lg: 'LG', samsung: 'Samsung', google: 'Google', motorola: 'Motorola', oneplus: 'OnePlus', xiaomi: 'Xiaomi', huawei: 'Huawei', oppo: 'OPPO', vivo: 'vivo', realme: 'realme', nokia: 'Nokia', sony: 'Sony', asus: 'ASUS', tcl: 'TCL', zte: 'ZTE'};

export function brandName(raw) {
  const key = String(raw || '').trim().toLowerCase();
  if (BRANDS[key]) return BRANDS[key];
  return key ? key[0].toUpperCase() + key.slice(1) : '';
}

/** Parses `adb devices -l` into [{serial, state, model}]. */
export function parseDevices(output) {
  return String(output || '').split(/\r?\n/).slice(1).map((line) => line.trim()).filter(Boolean).map((line) => {
    const [serial, state] = line.split(/\s+/);
    const model = /model:(\S+)/.exec(line)?.[1]?.replace(/_/g, '-') || '';
    return {serial, state, model};
  }).filter((item) => item.serial && item.state);
}

function luhn(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let n = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return sum % 10 === 0;
}

/** Reads the IMEI out of `service call iphonesubinfo 1` (a Parcel hex dump whose text column holds the digits). Returns '' unless it is a valid 15-digit IMEI. */
export function parseImei(output) {
  const text = [...String(output || '').matchAll(/'([^']*)'/g)].map((match) => match[1]).join('');
  const digits = text.replace(/\D/g, '');
  const candidate = digits.slice(0, 15);
  return candidate.length === 15 && luhn(candidate) ? candidate : '';
}

/** The marketed capacity for a user-data size: the phone reports only the data partition (a "32 GB" phone shows about 16-25 GB), so round up to the next standard size. */
export function marketedCapacity(dataKilobytes) {
  const gb = Number(dataKilobytes) / 1024 / 1024;
  if (!Number.isFinite(gb) || gb <= 0) return '';
  const size = STANDARD_GB.find((candidate) => candidate >= gb) || Math.ceil(gb);
  return size >= 1024 ? `${size / 1024} TB` : `${size} GB`;
}

function adbPath() {
  if (process.env.ADB_PATH) return process.env.ADB_PATH;
  for (const root of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk')]) {
    if (!root) continue;
    const candidate = path.join(root, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
    if (existsSync(candidate)) return candidate;
  }
  return 'adb';
}

export function adb(args, {timeout = 8000} = {}) {
  return new Promise((resolve, reject) => {
    execFile(adbPath(), args, {timeout, windowsHide: true, maxBuffer: 1024 * 1024}, (error, stdout) => (error ? reject(error) : resolve(String(stdout))));
  });
}

/** Parses the output of a bare `getprop` ("[name]: [value]" lines) into an object. */
export function parseProps(output) {
  const props = {};
  for (const match of String(output || '').matchAll(/^\[([^\]]+)\]: \[([^\]]*)\]\s*$/gm)) props[match[1]] = match[2];
  return props;
}

export async function listDevices() {
  return parseDevices(await adb(['devices', '-l']));
}

export async function detect(serial) {
  const ready = (await listDevices()).filter((item) => item.state === 'device');
  const chosen = serial ? ready.find((item) => item.serial === serial) : ready[0];
  if (!chosen) {
    const unauthorised = !serial && (await listDevices()).some((item) => item.state === 'unauthorized');
    const error = new Error(unauthorised ? 'The phone is connected but this computer is not authorised. Unlock the phone and tap Allow on the USB debugging prompt.' : 'No phone was found over USB. Connect it, unlock it and turn on USB debugging.');
    error.status = 404;
    throw error;
  }
  const id = chosen.serial;
  // One call for every property: several parallel adb calls to one phone randomly fail, and a half-filled registration is worse than a slightly slower one.
  const props = parseProps(await adb(['-s', id, 'shell', 'getprop']));
  const manufacturer = props['ro.product.manufacturer'] || props['ro.product.brand'] || '';
  const model = props['ro.product.model'] || '';
  const marketName = props['ro.product.marketname'] || '';
  const release = props['ro.build.version.release'] || '';
  const sdk = props['ro.build.version.sdk'] || '';
  const serialNo = props['ro.serialno'] || '';
  const patch = props['ro.build.version.security_patch'] || '';
  const imei = parseImei(await adb(['-s', id, 'shell', 'service', 'call', 'iphonesubinfo', '1']).catch(() => ''));
  const dataLine = (await adb(['-s', id, 'shell', 'df', '/data']).catch(() => '')).trim().split(/\r?\n/).pop() || '';
  const dataKb = Number(dataLine.trim().split(/\s+/)[1]);
  const maker = brandName(manufacturer);
  return {
    adbSerial: id,
    deviceType: 'phone',
    brand: maker,
    model: marketName || model,
    modelNumber: model,
    deviceName: [maker, marketName || model].filter(Boolean).join(' '),
    osFamily: 'Android',
    osVersion: release ? `Android ${release}${sdk ? ` (API ${sdk})` : ''}` : 'Android',
    securityPatch: patch || undefined,
    serial: serialNo || id,
    imei,
    storageCapacity: marketedCapacity(dataKb),
  };
}

function send(res, status, body, origin) {
  const headers = {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Origin'};
  if (origin) Object.assign(headers, {'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type'});
  res.writeHead(status, headers);
  res.end(JSON.stringify(body));
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const host = String(req.headers.host || '').toLowerCase();
    if (host !== `localhost:${PORT}` && host !== `127.0.0.1:${PORT}`) return send(res, 403, {error: 'Not allowed.'}); // DNS-rebinding guard
    const origin = String(req.headers.origin || '');
    if (origin && !ALLOWED_ORIGINS.has(origin)) return send(res, 403, {error: 'This page is not allowed to use the USB agent.'});
    if (req.method === 'OPTIONS') return send(res, 204, {}, origin || undefined);
    if (req.method !== 'GET') return send(res, 405, {error: 'Read-only.'}, origin || undefined);
    const url = new URL(req.url || '/', `http://localhost:${PORT}`);
    try {
      if (url.pathname === '/health') return send(res, 200, {ok: true, agent: 'isavecloud-usb-agent'}, origin || undefined);
      if (url.pathname === '/devices') return send(res, 200, {devices: await listDevices()}, origin || undefined);
      if (url.pathname === '/device-detect') {
        const serial = url.searchParams.get('serial') || undefined;
        if (serial && !SERIAL.test(serial)) return send(res, 400, {error: 'Invalid serial.'}, origin || undefined);
        return send(res, 200, await detect(serial), origin || undefined);
      }
      return send(res, 404, {error: 'Not found.'}, origin || undefined);
    } catch (error) {
      const missing = error?.code === 'ENOENT';
      return send(res, error.status || 500, {error: missing ? 'adb was not found. Install Android platform-tools or set ADB_PATH.' : error.message || 'The phone could not be read.'}, origin || undefined);
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createServer().listen(PORT, '127.0.0.1', () => console.log(`iSaveCloud USB agent listening on http://127.0.0.1:${PORT} (read-only; phones plugged into this computer)`));
}
