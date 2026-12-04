#!/usr/bin/env node
'use strict';
/**
 * Real-device certification CLI. Drives the public MDM user API against ONE target with a dedicated test account.
 *
 *   node certification/run.js --target https://mdm.staging.example.com --confirm-environment mdm.staging.example.com \
 *        --device-class ios-supervised --operator "Name" --device "iPhone 15, iOS 18.2" [--attest attest.json] [--out reports]
 *
 * Environment: CERT_ACCESS_TOKEN | CERT_TOKEN_FILE, CERT_ALLOWED_HOSTS, CERT_FORBIDDEN_HOSTS, CERT_REPORT_KEY, CERT_OTHER_ACCESS_TOKEN, CERT_MANAGED_APPLE_ID.
 * This tool never changes production: remote hosts must be allow-listed and retyped, destructive steps need an explicit flag and phrase.
 */
const fs = require('fs');
const path = require('path');
const readline = require('readline');
const {runCertification} = require('./lib/runner');
const {toMarkdown} = require('./lib/report');
const {DEVICE_CLASSES} = require('./lib/scenarios');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const key = argv[i].slice(2).replace(/-([a-z])/g, (_m, c) => c.toUpperCase());
    out[key] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.target || !args.deviceClass) {
    console.log(`Usage: node certification/run.js --target <url> --device-class <${Object.keys(DEVICE_CLASSES).join('|')}> [--confirm-environment <host>] [--operator <name>] [--device <description>] [--attest <file.json>] [--interactive] [--enroll-timeout-seconds <n>] [--command-timeout-seconds <n>] [--allow-destructive --erase-phrase "<phrase>"] [--out <dir>]`);
    process.exit(args.help ? 0 : 2);
  }
  const attestations = args.attest ? JSON.parse(fs.readFileSync(args.attest, 'utf8')) : {};
  const rl = args.interactive ? readline.createInterface({input: process.stdin, output: process.stdout}) : null;
  const question = text => new Promise(resolve => rl.question(text, resolve));
  const report = await runCertification({
    target: args.target, confirmEnvironment: args.confirmEnvironment, deviceClass: args.deviceClass, operator: args.operator, deviceDescription: args.device,
    attestations, rehearsal: Boolean(args.rehearsal), allowDestructive: Boolean(args.allowDestructive), erasePhrase: args.erasePhrase, reportKey: process.env.CERT_REPORT_KEY,
    otherToken: process.env.CERT_OTHER_ACCESS_TOKEN, managedAppleId: process.env.CERT_MANAGED_APPLE_ID,
    // Optional shorter waits, mainly for rehearsals with no phone. Defaults (10 min enrol, 5 min command) apply when omitted.
    ...(Number(args.enrollTimeoutSeconds) > 0 ? {enrollTimeoutMs: Number(args.enrollTimeoutSeconds) * 1000} : {}),
    ...(Number(args.commandTimeoutSeconds) > 0 ? {commandTimeoutMs: Number(args.commandTimeoutSeconds) * 1000} : {}),
    ask: rl ? async step => {
      const a = (await question(`\n[${step.id}] ${step.title}\n  ${step.prompt}\n  Result (pass/fail/skip): `)).trim().toLowerCase();
      if (a !== 'pass' && a !== 'fail') return null;
      return {result: a, operator: args.operator, note: (await question('  Note: ')).trim() || undefined};
    } : undefined,
    onStepUp: rl ? () => question('\nStep-up required: confirm your identity in the app, then press Enter. ') : undefined,
    onNewToken: rl ? async () => question('\nAccess token expired: update CERT_TOKEN_FILE, then press Enter. ') : undefined,
  });
  rl?.close();
  const dir = path.resolve(args.out || 'certification/reports');
  fs.mkdirSync(dir, {recursive: true});
  const base = path.join(dir, `${args.deviceClass}-${report.meta.runId}`);
  fs.writeFileSync(`${base}.json`, JSON.stringify(report, null, 2));
  fs.writeFileSync(`${base}.md`, toMarkdown(report));
  console.log(`${report.verdict}\n${JSON.stringify(report.counts)}\nReport: ${base}.md`);
  process.exit(report.verdict === 'PASSED' ? 0 : 1);
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exit(2); });
module.exports = {parseArgs};
