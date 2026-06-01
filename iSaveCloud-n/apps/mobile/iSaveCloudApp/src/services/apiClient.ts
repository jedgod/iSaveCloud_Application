export const API_BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL || "http://localhost:4000/api/v1";
export async function api(path: string, options: RequestInit = {}) {
  const res = await fetch(`${API_BASE_URL}${path}`, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}
