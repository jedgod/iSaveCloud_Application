//isavecloud-backend-server-wire-pack/apps/web/lib/api.ts

import { createApiClient } from "@isavecloud/sdk";
import { tokenStore } from "./token-store";

export const api = createApiClient({
  baseURL: process.env.NEXT_PUBLIC_API_BASE_URL || "http://localhost:4000/api/v1",
  getAccessToken: () => tokenStore.getAccessToken(),
  onUnauthorized: () => tokenStore.clear()
});
