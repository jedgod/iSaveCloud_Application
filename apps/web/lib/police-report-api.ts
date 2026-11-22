const API_BASE = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') ?? '/api';

// Must match the statement the server hashes and records (ATTESTATION_VERSION 'v1' in the API).
export const OWNER_ATTESTATION_VERSION = 'v1';
export const OWNER_ATTESTATION_TEXT =
  'I am the owner of this device and the account holder named in this report. The information I provided is true and complete ' +
  'to the best of my knowledge, and I understand it may be shared with law enforcement.';

export function policeReportUrl(caseId: string) {
  return `${API_BASE}/recovery-cases/${encodeURIComponent(caseId)}/police-report`;
}

async function failureMessage(response: Response, fallback: string) {
  try {
    const body = await response.clone().json();
    if (body && typeof body.error === 'string') return body.error;
  } catch {
    // not JSON
  }
  return fallback;
}

/**
 * The report is only produced for the authenticated owner after a recent step-up and an explicit ownership attestation, so it is
 * fetched with the session (not opened as a bare link). Step-up prompts are handled globally by StepUpGate.
 */
export async function downloadPoliceReport(caseId: string): Promise<void> {
  if (!window.confirm(`Ownership statement\n\n${OWNER_ATTESTATION_TEXT}\n\nSelect OK to confirm this statement and generate the report.`)) {
    throw new Error('Ownership statement was not confirmed.');
  }

  const attest = await fetch(`${policeReportUrl(caseId)}/attest`, {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({accept: true, statementVersion: OWNER_ATTESTATION_VERSION}),
  });
  if (!attest.ok) throw new Error(await failureMessage(attest, 'Could not record the ownership statement.'));

  const report = await fetch(policeReportUrl(caseId));
  if (!report.ok) throw new Error(await failureMessage(report, 'Could not generate the police report.'));

  const objectUrl = URL.createObjectURL(await report.blob());
  window.open(objectUrl, '_blank', 'noopener,noreferrer');
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}
