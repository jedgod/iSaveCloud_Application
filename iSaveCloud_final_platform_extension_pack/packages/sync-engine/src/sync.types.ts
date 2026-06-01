export type SyncDirection = 'UPLOAD' | 'DOWNLOAD' | 'BIDIRECTIONAL';
export type SyncFileState = { path:string; size:number; modifiedAt:string; contentHash?:string; versionId?:string; deleted?:boolean };
export type SyncConflict = { path:string; local:SyncFileState; remote:SyncFileState; reason:'BOTH_MODIFIED'|'DELETE_MODIFY'|'VERSION_MISMATCH' };
export type SyncPlanItem = { action:'UPLOAD'|'DOWNLOAD'|'DELETE_LOCAL'|'DELETE_REMOTE'|'CONFLICT'|'NOOP'; path:string; conflict?:SyncConflict };
