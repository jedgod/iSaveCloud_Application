export type UserRole = 'USER' | 'ADMIN' | 'STAFF';
export type FileKind = 'DOCUMENT' | 'IMAGE' | 'VIDEO' | 'AUDIO' | 'ARCHIVE' | 'OTHER';
export type CloudFile = { id:string; name:string; size:number; kind:FileKind; encrypted:boolean; updatedAt:string };
export type Device = { id:string; name:string; platform:string; trusted:boolean; lastSeen:string };
export type Plan = { id:string; name:string; storageGb:number; priceMonthly:number };
export const plans: Plan[] = [
  { id:'free', name:'Free', storageGb:5, priceMonthly:0 },
  { id:'pro', name:'Pro', storageGb:250, priceMonthly:7.99 },
  { id:'business', name:'Business', storageGb:2000, priceMonthly:19.99 },
];
export const formatBytes = (bytes:number) => bytes < 1024 ? `${bytes} B` : bytes < 1048576 ? `${(bytes/1024).toFixed(1)} KB` : `${(bytes/1048576).toFixed(1)} MB`;
