export function resolveConflict<T>(local:T, remote:T){ return remote ?? local; }
