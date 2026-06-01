import { api } from "../../services/apiClient";
export function listDevices(token: string) { return api("/devices", { headers: { Authorization: `Bearer ${token}` } }); }
export function createDevice(token: string, payload: unknown) { return api("/devices", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(payload) }); }
