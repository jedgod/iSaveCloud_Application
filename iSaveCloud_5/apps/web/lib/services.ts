import { api, API_BASE } from "./api";
import type { BackupJob, Device, FileItem, Plan, SecuritySettings, SharedLink, Subscription, VaultItem } from "./types";
export const filesApi = {
  list: () => api.get<FileItem[]>("/files"),
  createFolder: (name: string) => api.post<FileItem>("/files/folders", { name }),
  remove: (id: string) => api.delete(`/files/${id}`),
  async upload(file: File) {
    const presign = await api.post<{ uploadUrl: string; fileId: string; storageKey: string }>("/uploads/presign", { name: file.name, size: file.size, mimeType: file.type });
    await fetch(presign.uploadUrl, { method: "PUT", body: file, headers: { "Content-Type": file.type || "application/octet-stream" } });
    return api.post<FileItem>("/uploads/complete", { fileId: presign.fileId, storageKey: presign.storageKey });
  },
  downloadUrl: (id: string) => `${API_BASE}/files/${id}/download`
};
export const vaultApi = {
  list: () => api.get<VaultItem[]>("/vault/items"),
  unlock: (pin: string) => api.post<{ vaultToken: string; expiresAt: string }>("/vault/unlock", { pin }),
  create: (body: { title: string; type: string; secret: string; vaultToken: string }) => api.post<VaultItem>("/vault/items", body)
};
export const sharingApi = {
  list: () => api.get<SharedLink[]>("/sharing/links"),
  create: (body: { fileId: string; expiresInDays: number; password?: string }) => api.post<SharedLink>("/sharing/links", body),
  remove: (id: string) => api.delete(`/sharing/links/${id}`)
};
export const devicesApi = { list: () => api.get<Device[]>("/devices"), revoke: (id: string) => api.delete(`/devices/${id}`) };
export const billingApi = { plans: () => api.get<Plan[]>("/billing/plans"), subscription: () => api.get<Subscription>("/billing/subscription"), checkout: (planId: string) => api.post<{ url: string }>("/billing/checkout", { planId }) };
export const backupsApi = { list: () => api.get<BackupJob[]>("/backups/jobs"), create: (body: { source: string; schedule: string }) => api.post<BackupJob>("/backups/jobs", body) };
export const settingsApi = { security: () => api.get<SecuritySettings>("/settings/security"), updateSecurity: (body: Partial<SecuritySettings>) => api.patch<SecuritySettings>("/settings/security", body) };
