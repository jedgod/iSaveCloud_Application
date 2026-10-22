// Identity verifications last 15 minutes on the server. The id is kept for the tab session so
// the user does not have to verify the same customer again on another Staff page.
type Grant = {id: string; expiresAt: string};
const key = (userId: string) => `staff-verification:${userId}`;

export function saveGrant(userId: string, grant: Grant) {
  try {
    window.sessionStorage.setItem(key(userId), JSON.stringify(grant));
  } catch {
    // storage unavailable
  }
}
export function readGrant(userId: string): Grant | null {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(key(userId)) || 'null') as Grant | null;
    return value && new Date(value.expiresAt).getTime() > Date.now() ? value : null;
  } catch {
    return null;
  }
}
export function clearGrant(userId: string) {
  try {
    window.sessionStorage.removeItem(key(userId));
  } catch {
    // storage unavailable
  }
}
