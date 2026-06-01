import type {UserRole} from '../../data/models/User';

export function isAdmin(role: UserRole): boolean {
  return role === 'admin';
}

export function canEditUser(currentUserId: number, targetUserId: number, role: UserRole): boolean {
  return isAdmin(role) || currentUserId === targetUserId;
}
