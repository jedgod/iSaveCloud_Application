import { api } from "../../services/apiClient";
export function openTheftCase(token: string, deviceId: string, summary: string) { return api("/theft-mode/cases", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify({ deviceId, summary }) }); }
