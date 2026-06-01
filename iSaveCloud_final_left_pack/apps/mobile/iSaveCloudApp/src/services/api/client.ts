import axios from "axios";
import * as SecureStore from "expo-secure-store";

const API_BASE_URL = process.env.EXPO_PUBLIC_API_BASE_URL || "http://10.0.2.2:4000/api/v1";

export const mobileApi = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000,
  headers: { "Content-Type": "application/json" }
});

mobileApi.interceptors.request.use(async (config) => {
  const token = await SecureStore.getItemAsync("isavecloud.accessToken");
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

export async function saveTokens(tokens: { accessToken: string; refreshToken: string }) {
  await SecureStore.setItemAsync("isavecloud.accessToken", tokens.accessToken);
  await SecureStore.setItemAsync("isavecloud.refreshToken", tokens.refreshToken);
}

export async function clearTokens() {
  await SecureStore.deleteItemAsync("isavecloud.accessToken");
  await SecureStore.deleteItemAsync("isavecloud.refreshToken");
}
