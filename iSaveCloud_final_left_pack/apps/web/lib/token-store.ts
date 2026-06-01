export const tokenStore = {
  getAccessToken() {
    if (typeof window === "undefined") return null;
    return localStorage.getItem("isavecloud.accessToken");
  },
  getRefreshToken() {
    if (typeof window === "undefined") return null;
    return localStorage.getItem("isavecloud.refreshToken");
  },
  setTokens(tokens: { accessToken: string; refreshToken: string }) {
    localStorage.setItem("isavecloud.accessToken", tokens.accessToken);
    localStorage.setItem("isavecloud.refreshToken", tokens.refreshToken);
  },
  clear() {
    localStorage.removeItem("isavecloud.accessToken");
    localStorage.removeItem("isavecloud.refreshToken");
  }
};
