import { api } from "./api";
export async function mockUpgrade(plan: "basic" | "pro" | "enterprise") { const { data } = await api.post("/billing/mock-upgrade", { plan }); return data; }
