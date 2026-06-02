import {getCurrentUser} from '@/lib/current-user';

const API_BASE = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, '') ?? '/api';

export function fileContentUrl(fileId: string) {
  return `${API_BASE}/secure-files/${encodeURIComponent(fileId)}/content`;
}

export function filePreviewUrl(fileId: string) {
  return `${API_BASE}/secure-files/${encodeURIComponent(fileId)}/preview`;
}

export async function logFileView(fileId: string) {
  const user = getCurrentUser();

  try {
    await fetch(
      `${API_BASE}/secure-files/${encodeURIComponent(fileId)}/view-log`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          actorName: user.fullName,
          actorEmail: user.email,
          device: 'Web Dashboard',
          viewer: 'enterprise-file-viewer',
        }),
      },
    );
  } catch {
    // Viewing must not fail just because audit telemetry is temporarily unavailable.
  }
}
