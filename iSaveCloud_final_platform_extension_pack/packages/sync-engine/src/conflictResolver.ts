import { SyncConflict, SyncPlanItem } from './sync.types';
export function detectConflict(local:any, remote:any): SyncConflict | null {
  if (!local || !remote) return null;
  const bothModified = local.contentHash && remote.contentHash && local.contentHash !== remote.contentHash && local.versionId !== remote.versionId;
  if (bothModified) return { path: local.path, local, remote, reason: 'BOTH_MODIFIED' };
  if (local.deleted && !remote.deleted) return { path: local.path, local, remote, reason: 'DELETE_MODIFY' };
  return null;
}
export function conflictToPlan(conflict: SyncConflict): SyncPlanItem { return { action: 'CONFLICT', path: conflict.path, conflict }; }
