import { mobileApi, saveTokens } from "../../../services/api/client";

export async function login(email: string, password: string) {
  const { data } = await mobileApi.post("/auth/login", { email, password });
  await saveTokens(data);
  return data.user;
}

export async function register(name: string, email: string, password: string) {
  const { data } = await mobileApi.post("/auth/register", { name, email, password });
  await saveTokens(data);
  return data.user;
}

export async function me() {
  const { data } = await mobileApi.get("/auth/me");
  return data;
}
