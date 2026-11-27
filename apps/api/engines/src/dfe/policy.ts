import { DiskPosture } from "../shared/types";

export function evaluateDiskEncryption(posture: DiskPosture | null, now = Date.now()): {
  compliant: boolean; reason: string;
} {
  if (!posture) return { compliant: false, reason: "NO_ENCRYPTION_EVIDENCE" };
  const collected = Date.parse(posture.collectedAt);
  if (!Number.isFinite(collected) || now - collected > 24 * 60 * 60_000 || collected > now + 30_000)
    return { compliant: false, reason: "STALE_ENCRYPTION_EVIDENCE" };
  if (posture.state !== "ENABLED") return { compliant: false, reason: `DISK_ENCRYPTION_${posture.state}` };
  if (!posture.mechanism || !posture.evidenceDigest)
    return { compliant: false, reason: "INCOMPLETE_ENCRYPTION_EVIDENCE" };
  return { compliant: true, reason: "NATIVE_DISK_ENCRYPTION_REPORTED_ENABLED" };
}
