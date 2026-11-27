import { createHash } from "node:crypto";
import { CommandPayload } from "./types";

/** Stable canonical representation: explicit field order; do not JSON.stringify arbitrary objects. */
export function canonicalCommand(p: CommandPayload): string {
  const ordered = {
    version: p.version, commandId: p.commandId, tenantId: p.tenantId,
    ownerId: p.ownerId, deviceId: p.deviceId, action: p.action,
    issuedAt: p.issuedAt, expiresAt: p.expiresAt, nonce: p.nonce,
    audience: p.audience, reason: p.reason, policyVersion: p.policyVersion
  };
  return JSON.stringify(ordered);
}

export function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}
