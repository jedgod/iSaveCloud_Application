import * as SecureStore from "expo-secure-store";
import { api } from "./api";
export async function registerUser(payload: { fullName: string; email: string; password: string }) { const { data } = await api.post("/auth/register", payload); return data; }
export async function loginUser(payload: { email: string; password: string }) { const { data } = await api.post("/auth/login", payload); await SecureStore.setItemAsync("isavecloud_token", data.token); return data; }
export async function getMe() { const { data } = await api.get("/me"); return data; }
export async function logout() { await SecureStore.deleteItemAsync("isavecloud_token"); }
