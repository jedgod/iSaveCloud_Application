import { api } from "../../services/api/http";
import type { VaultItem } from "../../services/api/types";
export const vaultService={ list:()=>api.get<VaultItem[]>("/vault/items"), unlock:(pin:string)=>api.post<{vaultToken:string;expiresAt:string}>("/vault/unlock",{pin}), create:(body:{title:string;type:string;secret:string;vaultToken:string})=>api.post<VaultItem>("/vault/items",body) };
