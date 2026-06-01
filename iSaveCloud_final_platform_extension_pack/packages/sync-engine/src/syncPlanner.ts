import { detectConflict, conflictToPlan } from './conflictResolver';
import { SyncFileState, SyncPlanItem } from './sync.types';
export function createSyncPlan(localFiles:SyncFileState[], remoteFiles:SyncFileState[]): SyncPlanItem[] {
  const plan: SyncPlanItem[] = [];
  const remoteByPath = new Map(remoteFiles.map(f=>[f.path,f]));
  const localByPath = new Map(localFiles.map(f=>[f.path,f]));
  for (const local of localFiles) {
    const remote = remoteByPath.get(local.path);
    if (!remote) { plan.push({action:'UPLOAD',path:local.path}); continue; }
    const conflict = detectConflict(local, remote);
    if (conflict) { plan.push(conflictToPlan(conflict)); continue; }
    if (local.contentHash !== remote.contentHash) {
      plan.push({ action: new Date(local.modifiedAt).getTime() >= new Date(remote.modifiedAt).getTime() ? 'UPLOAD' : 'DOWNLOAD', path: local.path });
    } else plan.push({action:'NOOP',path:local.path});
  }
  for (const remote of remoteFiles) if (!localByPath.has(remote.path)) plan.push({action:'DOWNLOAD',path:remote.path});
  return plan;
}
