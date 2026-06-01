export type User={id:string;name:string;email:string};
export type AuthResponse={accessToken:string;refreshToken:string;user:User};
export type FileItem={id:string;name:string;type:"FILE"|"FOLDER";size?:number};
export type VaultItem={id:string;title:string;type:string;maskedValue?:string};
export type Device={id:string;name:string;platform:string;trusted:boolean};
export type Plan={id:string;name:string;price:number;storageGb:number;features:string[]};
export type BackupJob={id:string;source:string;status:string;schedule:string};
