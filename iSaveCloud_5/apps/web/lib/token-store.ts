const ACCESS = "isavecloud.accessToken";
const REFRESH = "isavecloud.refreshToken";
export const tokenStore = {
  get access() { if (typeof window === "undefined") return null; return localStorage.getItem(ACCESS); },
  get refresh() { if (typeof window === "undefined") return null; return localStorage.getItem(REFRESH); },
  set(accessToken: string, refreshToken: string) { localStorage.setItem(ACCESS, accessToken); localStorage.setItem(REFRESH, refreshToken); },
  clear() { localStorage.removeItem(ACCESS); localStorage.removeItem(REFRESH); }
};
