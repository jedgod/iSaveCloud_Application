import { tokenStore } from "./token-store";
const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api";
export class ApiError extends Error { constructor(public status: number, message: string, public payload?: unknown) { super(message); } }
async function request<T>(path: string, options: RequestInit = {}, retry = true): Promise<T> {
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData)) headers.set("Content-Type", "application/json");
  const token = tokenStore.access;
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  if (res.status === 401 && retry && tokenStore.refresh) {
    const refreshed = await fetch(`${API_BASE}/auth/refresh`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refreshToken: tokenStore.refresh }) });
    if (refreshed.ok) { const data = await refreshed.json(); tokenStore.set(data.accessToken, data.refreshToken); return request<T>(path, options, false); }
    tokenStore.clear();
  }
  const text = await res.text();
  const payload = text ? JSON.parse(text) : null;
  if (!res.ok) throw new ApiError(res.status, payload?.message ?? "Request failed", payload);
  return payload as T;
}
export const api = {
  get: <T>(p: string) => request<T>(p),
  post: <T>(p: string, body?: unknown) => request<T>(p, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) }),
  patch: <T>(p: string, body?: unknown) => request<T>(p, { method: "PATCH", body: body === undefined ? undefined : JSON.stringify(body) }),
  delete: <T>(p: string) => request<T>(p, { method: "DELETE" })
};
export { API_BASE };
