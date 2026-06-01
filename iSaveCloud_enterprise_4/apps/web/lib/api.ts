const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:4000/api";

type AuthResponse = {
  accessToken: string;
  refreshToken?: string;
};

async function post<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });

  const text = await res.text();
  const payload = text ? JSON.parse(text) : null;
  if (!res.ok) {
    throw new Error(payload?.message ?? "Request failed");
  }

  return payload as T;
}

export const authApi = {
  login: (email: string, password: string) => post<AuthResponse>("/auth/login", { email, password }),
  register: (email: string, name: string, password: string) => post<AuthResponse>("/auth/register", { email, name, password })
};
