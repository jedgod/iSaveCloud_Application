import { api } from "../../services/api/http";
import type { BackupJob } from "../../services/api/types";
export const backupService={ list:()=>api.get<BackupJob[]>("/backups/jobs"), create:(source:string,schedule:string)=>api.post<BackupJob>("/backups/jobs",{source,schedule}) };
