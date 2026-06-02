const API_BASE = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') ?? '/api';

export type EvidenceExportFormat = 'json' | 'pdf' | 'xlsx' | 'csv' | 'zip';

function buildPathVariants(caseId: string, format: EvidenceExportFormat) {
  const safeCaseId = encodeURIComponent(caseId);
  const safeFormat = encodeURIComponent(format);
  return [
    `/recovery-cases/${safeCaseId}/evidence/export?format=${safeFormat}`,
    `/recovery/cases/${safeCaseId}/evidence/export?format=${safeFormat}`,
  ];
}

function withBase(base: string, path: string) {
  const trimmedBase = base.replace(/\/$/, '');
  if (trimmedBase.startsWith('http://') || trimmedBase.startsWith('https://')) {
    return `${trimmedBase}${path}`;
  }
  return `${trimmedBase}${path}`;
}

function candidateUrls(caseId: string, format: EvidenceExportFormat) {
  const paths = buildPathVariants(caseId, format);
  const bases = ['/api', API_BASE, '/api/v1'];
  const seen = new Set<string>();
  const urls: string[] = [];

  for (const base of bases) {
    for (const path of paths) {
      const url = withBase(base, path);
      if (seen.has(url)) {
        continue;
      }
      seen.add(url);
      urls.push(url);
    }
  }

  return urls;
}

function toProbeUrl(downloadUrl: string) {
  return `${downloadUrl}&probe=1`;
}

async function findWorkingEndpoint(
  caseId: string,
  format: EvidenceExportFormat,
) {
  const urls = candidateUrls(caseId, format);

  for (const url of urls) {
    try {
      const response = await fetch(toProbeUrl(url), {
        method: 'GET',
      });

      if (response.ok) {
        return url;
      }
    } catch {
      // Try next endpoint candidate.
    }
  }

  return null;
}

async function recordExportEndpointSelection(input: {
  caseId: string;
  format: EvidenceExportFormat;
  selectedEndpoint: string;
  attemptedEndpoints: string[];
}) {
  try {
    await fetch(`${API_BASE}/client-telemetry`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        category: 'EXPORT_ENDPOINT_SELECTED',
        ...input,
        userAgent: navigator.userAgent,
        timestamp: new Date().toISOString(),
      }),
    });
  } catch {
    // Telemetry must never block export.
  }
}

export async function downloadEvidenceExport(
  caseId: string,
  format: EvidenceExportFormat,
) {
  const attemptedEndpoints = candidateUrls(caseId, format);
  const endpoint = await findWorkingEndpoint(caseId, format);

  if (!endpoint) {
    throw new Error('Evidence export endpoint not available');
  }

  await recordExportEndpointSelection({
    caseId,
    format,
    selectedEndpoint: endpoint,
    attemptedEndpoints,
  });

  console.info('[Evidence Export] Using endpoint:', endpoint);
  window.open(endpoint, '_blank', 'noopener,noreferrer');
}
