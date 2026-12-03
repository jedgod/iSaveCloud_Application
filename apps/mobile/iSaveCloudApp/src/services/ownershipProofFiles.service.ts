// R8.5 privacy: ownership-proof documents (receipts, invoices, photos of a purchase) are copied into the app's document folder so an upload can survive the
// picker. That folder is not tied to an account, so it must not outlive the signed-in session: on a shared or handed-over phone the next account must never
// find, list or preview the previous person's proof. This removes ONLY the local, on-device copies. The evidence already uploaded to the server (and any copy
// the server retains under legal hold) is untouched; nothing here calls the API.
import {Directory, Paths} from 'expo-file-system';

export const OWNERSHIP_PROOF_DIRECTORY = 'ownership-proofs';

/** Deletes every locally cached ownership-proof file. Best effort and never throws, so a failed cleanup cannot block sign-out. Returns whether the folder is gone. */
export function clearOwnershipProofFiles(): boolean {
  let clean = true;
  // Resolve each base inside the try: on web, expo-file-system has no native module and even reading Paths.document throws.
  for (const base of [() => Paths.document, () => Paths.cache]) {
    try {
      const directory = new Directory(base(), OWNERSHIP_PROOF_DIRECTORY);
      if (directory.exists) directory.delete();
    } catch {
      clean = false;
    }
  }
  return clean;
}
