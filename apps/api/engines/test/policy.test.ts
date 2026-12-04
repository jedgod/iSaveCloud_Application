import { describe, it, expect } from "vitest";
import { evaluateSensitiveAction } from "../src/sil/policy";
import { Actor, DecisionContext, DeviceTrust } from "../src/sil/types";

const actor: Actor = {
  id: "owner-1", kind: "OWNER", tenantId: "tenant-1", sessionId: "s-1",
  authenticatedAt: new Date(), stepUpAt: new Date(), authnMethod: "PASSKEY"
};
const device: DeviceTrust = {
  id: "device-1", tenantId: "tenant-1", ownerId: "owner-1", managed: true,
  attested: true, attestedAt: new Date(), revoked: false, publicKeyThumbprint: "thumb"
};
// Fresh copies per test: the package's original shared one actor and one device, so a test that changed them (personal device, stale attestation, revoked) broke every later test.
const base = (): DecisionContext => ({
  actor: { ...actor }, device: { ...device }, action: "REMOTE_WIPE", now: new Date(),
  requestId: "req-1", reason: "Owner-authorized stolen device",
  backupVerified: true, recoveryApproved: true, sameDeviceSessionVerified: true
});

describe("SIL policy", () => {
  it("allows only when all destructive-action conditions are present", () => {
    expect(evaluateSensitiveAction(base()).allowed).toBe(true);
  });
  it("denies personal devices", () => {
    const c = base(); c.device.managed = false;
    expect(evaluateSensitiveAction(c).code).toBe("MANAGED_ENROLLMENT_REQUIRED");
  });
  it("denies stale attestation", () => {
    const c = base(); c.device.attestedAt = new Date(Date.now() - 60 * 60_000);
    expect(evaluateSensitiveAction(c).code).toBe("FRESH_ATTESTATION_REQUIRED");
  });
  it("denies without recovery authorization", () => {
    const c = base(); c.recoveryApproved = false;
    expect(evaluateSensitiveAction(c).code).toBe("R6_R7_RECOVERY_APPROVAL_REQUIRED");
  });
  it("denies wipe without verified backup", () => {
    const c = base(); c.backupVerified = false;
    expect(evaluateSensitiveAction(c).code).toBe("VERIFIED_BACKUP_REQUIRED");
  });
  it("denies cross-tenant device access", () => {
    const c = base(); c.device.tenantId = "tenant-2";
    expect(evaluateSensitiveAction(c).code).toBe("TENANT_MISMATCH");
  });
  it("denies revoked devices", () => {
    const c = base(); c.device.revoked = true;
    expect(evaluateSensitiveAction(c).code).toBe("DEVICE_REVOKED");
  });
  it("requires independent second approver for admin wipe", () => {
    const c = base(); c.actor.kind = "ADMIN"; c.secondApproverId = c.actor.id;
    expect(evaluateSensitiveAction(c).code).toBe("INDEPENDENT_SECOND_APPROVER_REQUIRED");
  });
});
