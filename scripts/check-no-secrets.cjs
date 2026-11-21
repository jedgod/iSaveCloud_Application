#!/usr/bin/env node
'use strict';
/**
 * Fails when a tracked file contains something that looks like a real credential. Never prints the matched value: only
 * file, line and rule. Usage: node scripts/check-no-secrets.cjs [--staged]
 * Example files (*.example, *.sample) must keep placeholder values for every secret-looking variable.
 */
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PLACEHOLDER = /^(|your[_-].*|replace[-_ ].*|change[-_ ].*|\.{0,2}\/.*|change[_-]?me.*|<.*>|\$\{.*\}|xxx+|example.*|placeholder.*|test|dev|local|none|null|false|true|[0-9]+)$/i;
const SECRET_NAME = /(SECRET|TOKEN|PASSWORD|PRIVATE_KEY|API_KEY|PEPPER|ENCRYPTION_KEY|WEBHOOK_SECRET|REVENUECAT_.*KEY|PUBLIC_KEY)/i;

const RULES = [
  {name: 'revenuecat-secret-key', re: /\bsk_[A-Za-z0-9]{24,}\b/},
  {name: 'private-key-block', re: /-----BEGIN (?:RSA |EC |OPENSSH |)PRIVATE KEY-----/},
  {name: 'aws-access-key-id', re: /\bAKIA[0-9A-Z]{16}\b/},
  {name: 'long-hex-secret-assignment', re: /\b[A-Z0-9_]*(?:SECRET|TOKEN|PEPPER)[A-Z0-9_]*\s*=\s*[0-9a-f]{40,}\b/},
];

function scanText(file, text) {
  const findings = [];
  const isExample = /\.(example|sample)$/i.test(file) || /\.env\.[a-z.-]*example$/i.test(file);
  text.split(/\r?\n/).forEach((line, index) => {
    // test fixtures use obviously fake AWS ids (AKIATEST...)
    for (const rule of RULES) {
      if (rule.name === 'aws-access-key-id' && /(^|\/)test\//.test(file)) continue;
      if (rule.re.test(line)) findings.push({file, line: index + 1, rule: rule.name});
    }
    if (isExample) {
      const m = /^\s*([A-Z][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
      if (m && SECRET_NAME.test(m[1]) && !PLACEHOLDER.test(m[2].replace(/^['"]|['"]$/g, '')) && m[2].length >= 20) {
        findings.push({file, line: index + 1, rule: 'non-placeholder-value-in-example-file'});
      }
    }
  });
  return findings;
}

function trackedFiles(staged) {
  const args = staged ? ['diff', '--cached', '--name-only', '--diff-filter=ACM'] : ['ls-files'];
  return execFileSync('git', args, {encoding: 'utf8', maxBuffer: 64 * 1024 * 1024}).split('\n').filter(Boolean);
}

function main() {
  const staged = process.argv.includes('--staged');
  const findings = [];
  for (const file of trackedFiles(staged)) {
    // archived source packs at the repository root are not part of the active codebase (also excluded from Jest and ESLint)
    if (/^(iSaveCloud[-_A-Za-z0-9]*|isavecloud[-_A-Za-z0-9.]+|isave-[a-z-]+)\//.test(file)) continue;
    if (/(^|\/)(node_modules|\.next|dist|artifacts)\//.test(file) || /\.(png|jpe?g|gif|pdf|zip|tgz|ico|woff2?)$/i.test(file)) continue;
    const full = path.resolve(file);
    let stat;
    try { stat = fs.statSync(full); } catch { continue; }
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) continue;
    findings.push(...scanText(file, fs.readFileSync(full, 'utf8')));
  }
  if (findings.length) {
    console.error('Possible committed credentials (values are not shown):');
    for (const f of findings) console.error(`  ${f.file}:${f.line}  ${f.rule}`);
    console.error('Remove the value, move it to an ignored env file, and rotate the credential if it was ever shared.');
    process.exit(1);
  }
  console.log('check-no-secrets: no credential-like values found in tracked files.');
}

if (require.main === module) main();
module.exports = {scanText};
