/** Vault storage is not built yet. This reports that plainly; it never pretends to hold items. */
export const VAULT_AVAILABLE = false;

export async function getVaultItems(): Promise<never> {
  throw new Error('The secure vault is not available yet.');
}
