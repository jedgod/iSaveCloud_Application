import axios from "axios";
import * as SecureStore from "expo-secure-store";
export const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://10.0.2.2:4000/api";
export const api = axios.create({ baseURL: API_URL, timeout: 15000 });
api.interceptors.request.use(async (config) => {
  const token = await SecureStore.getItemAsync("isavecloud_token");
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});
