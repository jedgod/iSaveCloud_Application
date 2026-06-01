import { api } from "../../services/api/http";
import type { Plan } from "../../services/api/types";
export const billingService={ plans:()=>api.get<Plan[]>("/billing/plans"), checkout:(planId:string)=>api.post<{url:string}>("/billing/checkout",{planId}) };
