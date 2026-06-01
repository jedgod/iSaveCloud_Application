import axios, { AxiosInstance } from "axios";

export type AuthTokens = {
  accessToken: string;
  refreshToken: string;
};

export type ApiClientOptions = {
  baseURL: string;
  getAccessToken?: () => string | null | Promise<string | null>;
  onUnauthorized?: () => void | Promise<void>;
};

export function createApiClient(options: ApiClientOptions) {
  const api: AxiosInstance = axios.create({
    baseURL: options.baseURL,
    timeout: 30000,
    headers: { "Content-Type": "application/json" }
  });

  api.interceptors.request.use(async (config) => {
    const token = options.getAccessToken ? await options.getAccessToken() : null;
    if (token) config.headers.Authorization = `Bearer ${token}`;
    return config;
  });

  api.interceptors.response.use(
    (res) => res,
    async (error) => {
      if (error?.response?.status === 401 && options.onUnauthorized) {
        await options.onUnauthorized();
      }
      throw error;
    }
  );

  return {
    raw: api,

    health: () => api.get("/health").then((r) => r.data),

    auth: {
      register: (input: { name: string; email: string; password: string }) =>
        api.post("/auth/register", input).then((r) => r.data),
      login: (input: { email: string; password: string }) =>
        api.post("/auth/login", input).then((r) => r.data),
      refresh: (refreshToken: string) =>
        api.post("/auth/refresh", { refreshToken }).then((r) => r.data),
      me: () => api.get("/auth/me").then((r) => r.data)
    },

    files: {
      list: () => api.get("/files").then((r) => r.data),
      createUploadUrl: (input: { fileName: string; contentType: string; size: number; folderId?: string }) =>
        api.post("/files/upload-url", input).then((r) => r.data),
      complete: (id: string) => api.post(`/files/${id}/complete`).then((r) => r.data),
      downloadUrl: (id: string) => api.get(`/files/${id}/download-url`).then((r) => r.data),
      trash: (id: string) => api.delete(`/files/${id}`).then((r) => r.data)
    },

    vault: {
      list: () => api.get("/vault").then((r) => r.data),
      create: (input: { title: string; category: string; secret: string }) =>
        api.post("/vault", input).then((r) => r.data),
      unlock: (pin: string) => api.post("/vault/unlock", { pin }).then((r) => r.data)
    },

    billing: {
      plans: () => api.get("/billing/plans").then((r) => r.data),
      subscription: () => api.get("/billing/subscription").then((r) => r.data),
      checkout: (planId: string) => api.post("/billing/checkout", { planId }).then((r) => r.data)
    },

    devices: {
      list: () => api.get("/devices").then((r) => r.data),
      register: (input: { name: string; platform: string }) => api.post("/devices", input).then((r) => r.data)
    },

    sharing: {
      list: () => api.get("/sharing").then((r) => r.data),
      createLink: (input: { fileId: string; expiresInDays?: number }) =>
        api.post("/sharing/links", input).then((r) => r.data)
    }
  };
}
