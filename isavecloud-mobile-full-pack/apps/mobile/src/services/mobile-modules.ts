import { api } from "./api";

export async function getFamilyMembers() {
  const res = await api.get("/mobile/family");
  return res.data;
}

export async function inviteFamilyMember(payload: { name: string; email: string; role: string }) {
  const res = await api.post("/mobile/family/invite", payload);
  return res.data;
}

export async function getActivityLog() {
  const res = await api.get("/mobile/activity");
  return res.data;
}

export async function getSettings() {
  const res = await api.get("/mobile/settings");
  return res.data;
}

export async function updateSettings(payload: any) {
  const res = await api.patch("/mobile/settings", payload);
  return res.data;
}

export async function getSupportHome() {
  const res = await api.get("/mobile/support");
  return res.data;
}

export async function createSupportTicket(payload: { subject: string; message: string; priority: string }) {
  const res = await api.post("/mobile/support/tickets", payload);
  return res.data;
}
