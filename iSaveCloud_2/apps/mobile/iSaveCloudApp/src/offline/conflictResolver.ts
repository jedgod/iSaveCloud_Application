export const resolveConflict=(local:any,remote:any)=> local.updatedAt>remote.updatedAt?local:remote;
