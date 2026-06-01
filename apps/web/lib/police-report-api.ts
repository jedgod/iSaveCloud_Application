const API_BASE =
  process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') ??
  '/api';

export function policeReportUrl(caseId: string) {
  return `${API_BASE}/recovery-cases/${caseId}/police-report`;
}

export function downloadPoliceReport(caseId: string) {
  window.open(policeReportUrl(caseId), '_blank', 'noopener,noreferrer');
}
