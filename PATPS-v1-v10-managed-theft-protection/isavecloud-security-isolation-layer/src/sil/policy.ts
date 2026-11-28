import { Actor, DecisionContext, SecurityDecision } from "./types";

const deny = (code: string): SecurityDecision =>
  ({ allowed: false, code, obligations: [] });

const allow = (...obligations: string[]): SecurityDecision =>
  ({ allowed: true, code: "ALLOW", obligations });

function recentStepUp(actor: Actor, now: Date, maxAgeMs = 5 * 60_000): boolean {
  return !!actor.stepUpAt &&
    actor.stepUpAt.getTime() <= now.getTime() &&
    now.getTime() - actor.stepUpAt.getTime() <= maxAgeMs &&
    (actor.authnMethod === "PASSKEY" || actor.authnMethod === "HARDWARE_KEY" || actor.authnMethod === "TOTP");
}

/**
 * Pure policy decision. Trusted facts (R6/R7 approval, backup verification,
 * attestation and same-device proof) must come from server-side adapters,
 * never request-body booleans.
 */
export function evaluateSensitiveAction(c: DecisionContext): SecurityDecision {
  const { actor, device, action, now } = c;

  if (!c.requestId || !c.reason?.trim()) return deny("MISSING_SECURITY_CONTEXT");
  if (actor.tenantId !== device.tenantId) return deny("TENANT_MISMATCH");
  if (device.revoked) return deny("DEVICE_REVOKED");

  if (actor.kind === "SERVICE") {
    const required = `sil:${action.toLowerCase()}`;
    if (!actor.serviceCapabilities?.includes(required)) return deny("SERVICE_SCOPE_DENIED");
  } else if (!recentStepUp(actor, now)) {
    return deny("FRESH_STEP_UP_REQUIRED");
  }

  if (["REMOTE_WIPE", "PREVENT_WIPE"].includes(action)) {
    if (!device.managed) return deny("MANAGED_ENROLLMENT_REQUIRED");
    if (!device.attested || !device.attestedAt ||
        now.getTime() - device.attestedAt.getTime() > 15 * 60_000 ||
        device.attestedAt.getTime() > now.getTime()) return deny("FRESH_ATTESTATION_REQUIRED");
    if (!c.sameDeviceSessionVerified) return deny("SAME_DEVICE_OR_TRUSTED_SESSION_REQUIRED");
    if (!c.recoveryApproved) return deny("R6_R7_RECOVERY_APPROVAL_REQUIRED");
    if (action === "REMOTE_WIPE" && c.backupVerified !== true) return deny("VERIFIED_BACKUP_REQUIRED");
    if (actor.kind === "ADMIN" && (!c.secondApproverId || c.secondApproverId === actor.id))
      return deny("INDEPENDENT_SECOND_APPROVER_REQUIRED");
    return allow("SIGNED_COMMAND", "SHORT_EXPIRY", "IMMUTABLE_AUDIT", "OWNER_NOTIFICATION");
  }

  if (action === "RECOVERY_RESTORE" && !c.recoveryApproved)
    return deny("RECOVERY_AUTHORIZATION_REQUIRED");

  return allow("SIGNED_COMMAND", "SHORT_EXPIRY", "IMMUTABLE_AUDIT");
}
