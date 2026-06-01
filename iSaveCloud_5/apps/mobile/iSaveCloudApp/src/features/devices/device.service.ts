import { api } from "../../services/api/http";
import type { Device } from "../../services/api/types";
export const deviceService={ list:()=>api.get<Device[]>("/devices"), revoke:(id:string)=>api.delete(`/devices/${id}`) };
