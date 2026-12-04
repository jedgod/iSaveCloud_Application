/** Sharing is not built yet. Reports that plainly instead of returning an empty list that looks like "nobody has access". */
export const SHARING_AVAILABLE = false;

export async function getPermissions(): Promise<never> {
  throw new Error('File sharing is not available yet.');
}
