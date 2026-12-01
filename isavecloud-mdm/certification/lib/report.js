'use strict';
const crypto = require('crypto');
const {redact} = require('./guards');

/**
 * Evidence log. Every step is appended with a hash that includes the previous step's hash, so an edited or removed step is detectable, and the
 * finished report can be HMAC-signed by whoever ran it (CERT_REPORT_KEY). A rehearsal against simulated devices is stamped as such and can never
 * produce a passing verdict.
 */
const canonical = value => JSON.stringify(value, (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b))) : v));
const sha = value => crypto.createHash('sha256').update(value).digest('hex');

class Report {
  constructor(meta) {
    this.meta = {...meta, startedAt: new Date().toISOString()};
    this.steps = [];
    this.prev = '';
  }

  /** status: pass | fail | manual-pending | skipped | blocked */
  add({id, title, status, automated, gate, evidence, operator, note}) {
    const entry = {seq: this.steps.length + 1, id, title, status, automated: automated !== false, gate: gate ?? null, evidence: redact(evidence ?? {}), operator: operator ?? null, note: note ?? null, at: new Date().toISOString()};
    entry.hash = sha(this.prev + canonical({...entry, hash: undefined}));
    this.prev = entry.hash;
    this.steps.push(entry);
    return entry;
  }

  get counts() {
    const out = {pass: 0, fail: 0, 'manual-pending': 0, skipped: 0, blocked: 0};
    for (const step of this.steps) out[step.status] = (out[step.status] ?? 0) + 1;
    return out;
  }

  verdict() {
    if (this.meta.rehearsal) return 'REHEARSAL: NOT EVIDENCE';
    const c = this.counts;
    if (c.fail > 0 || c.blocked > 0) return 'FAILED';
    if (c['manual-pending'] > 0) return 'INCOMPLETE: operator attestations missing';
    return 'PASSED';
  }

  finish({key} = {}) {
    const body = {meta: {...this.meta, finishedAt: new Date().toISOString()}, verdict: this.verdict(), counts: this.counts, steps: this.steps, chainHead: this.prev};
    const text = canonical(body);
    return {...body, digest: sha(text), signature: key ? crypto.createHmac('sha256', key).update(text).digest('hex') : null};
  }
}

/** Checks a finished report: step hashes chain, the digest matches, and (given the key) the signature is the operator's. */
function verifyReport(report, {key} = {}) {
  let prev = '';
  for (const step of report.steps) {
    const {hash, ...rest} = step;
    if (sha(prev + canonical({...rest, hash: undefined})) !== hash) return {ok: false, brokenAt: step.seq};
    prev = hash;
  }
  const {digest, signature, ...body} = report;
  const text = canonical(body);
  if (sha(text) !== digest) return {ok: false, reason: 'digest mismatch'};
  if (key && signature !== crypto.createHmac('sha256', key).update(text).digest('hex')) return {ok: false, reason: 'signature mismatch'};
  return {ok: true, signed: Boolean(signature)};
}

function toMarkdown(report) {
  const icon = {pass: 'PASS', fail: 'FAIL', 'manual-pending': 'PENDING', skipped: 'SKIP', blocked: 'BLOCKED'};
  const lines = [
    `# MDM real-device certification report`,
    ``,
    `**Verdict: ${report.verdict}**`,
    ``,
    `| | |`, `|---|---|`,
    `| Target | ${report.meta.target} |`, `| Device class | ${report.meta.deviceClass} |`, `| Device | ${report.meta.deviceDescription ?? 'not recorded'} |`,
    `| Operator | ${report.meta.operator ?? 'not recorded'} |`, `| Started | ${report.meta.startedAt} |`, `| Finished | ${report.meta.finishedAt} |`,
    `| Service | ${report.meta.service ?? 'unknown'} |`, `| Rehearsal | ${report.meta.rehearsal ? 'YES: simulated devices, not evidence' : 'no'} |`,
    ``,
    `Counts: ${Object.entries(report.counts).map(([k, v]) => `${k} ${v}`).join(', ')}`, ``,
    `| # | Step | Result | Type | Closure gate |`, `|---|---|---|---|---|`,
    ...report.steps.map(s => `| ${s.seq} | ${s.id}: ${s.title}${s.note ? `<br><sub>${String(s.note).replace(/\|/g, '/')}</sub>` : ''} | ${icon[s.status] ?? s.status} | ${s.automated ? 'automated' : 'operator'} | ${s.gate ?? ''} |`),
    ``,
    `Evidence digest: \`${report.digest}\`${report.signature ? `  \nSigned (HMAC-SHA256): \`${report.signature}\`` : '  \n(unsigned)'}`,
    ``,
  ];
  return lines.join('\n');
}

module.exports = {Report, verifyReport, toMarkdown};
