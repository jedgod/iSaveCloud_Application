import { mobileApi } from "../../services/api/client";

export async function listVaultItems() {
  const { data } = await mobileApi.get("/vault");
  return data;
}

export async function createVaultItem(input: { title: string; category: string; secret: string }) {
  const { data } = await mobileApi.post("/vault", input);
  return data;
}

export async function unlockVault(pin: string) {
  const { data } = await mobileApi.post("/vault/unlock", { pin });
  return data;
}
