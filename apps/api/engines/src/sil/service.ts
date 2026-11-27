import { randomUUID, randomBytes } from "node:crypto";
import { canonicalCommand, sha256 } from "./canonical";
import { evaluateSensitiveAction } from "./policy";
import { SecurityPorts } from "./ports";
import { SensitiveAction, SignedCommand } from "./types";

const DESTRUCTIVE = new Set<SensitiveAction>(["REMOTE_WIPE", "PREVENT_WIPE"]);
const COMMAND_TTL_MS = 90_000;

export class SecurityIsolationService {
  constructor(private readonly ports: SecurityPorts, private readonly signingKid: string,
              private readonly audience: string, private readonly policyVersion: string) {}

  async requestCommand(input: {
    sessionId: string; tenantId: string; deviceId: string;
    action: SensitiveAction; reason: string; requestId: string;
  }): Promise<{ commandId: string; status: "QUEUED" }> {
    if (input.action === "REMOTE_WIPE" && !this.ports.isRemoteWipeEnabled())
      throw new Error("REMOTE_WIPE_DISABLED");

    const actor = await this.ports.loadActorFromTrustedSession(input.sessionId);
    if (actor.tenantId !== input.tenantId) throw new Error("TENANT_MISMATCH");
    const device = await this.ports.loadDevice(input.deviceId, input.tenantId);

    // Re-check step-up and all sensitive facts server-side.
    if (actor.kind !== "SERVICE" && !(await this.ports.verifyStepUp(actor, input.action)))
      throw new Error("FRESH_STEP_UP_REQUIRED");

    const [recoveryApproved, backupVerified, sameDeviceSessionVerified] = await Promise.all([
      DESTRUCTIVE.has(input.action) ? this.ports.verifyR6R7Authorization({
        actorId: actor.id, tenantId: input.tenantId, deviceId: device.id,
        action: input.action, requestId: input.requestId
      }) : Promise.resolve(false),
      input.action === "REMOTE_WIPE" ? this.ports.verifyBackupReadiness(device.id, input.tenantId) : Promise.resolve(false),
      DESTRUCTIVE.has(input.action) ? this.ports.verifySameDeviceOrTrustedSession(actor, device) : Promise.resolve(false)
    ]);

    const decision = evaluateSensitiveAction({
      actor, device, action: input.action, now: new Date(), requestId: input.requestId,
      reason: input.reason, recoveryApproved, backupVerified, sameDeviceSessionVerified
    });
    if (!decision.allowed) throw new Error(decision.code);

    const now = Date.now();
    const payload = {
      version: 1 as const, commandId: randomUUID(), tenantId: input.tenantId,
      ownerId: device.ownerId, deviceId: device.id, action: input.action,
      issuedAt: now, expiresAt: now + COMMAND_TTL_MS,
      nonce: randomBytes(32).toString("base64url"), audience: this.audience,
      reason: input.reason.trim().slice(0, 500), policyVersion: this.policyVersion
    };
    const canonical = canonicalCommand(payload);
    const signature = await this.ports.signWithKms(this.signingKid, canonical);
    const command: SignedCommand = {
      payload,
      protectedHeader: { alg: "KMS-APPROVED-SIGNATURE", kid: this.signingKid, typ: "isc-command+jws" },
      signature
    };

    // Audit must commit before the command is made available to a worker.
    await this.ports.appendImmutableAudit({
      eventId: randomUUID(), tenantId: input.tenantId, actorId: actor.id,
      deviceId: device.id, action: input.action, outcome: "AUTHORIZED_AND_SIGNED",
      reason: decision.code, payloadHash: sha256(canonical)
    });

    await this.ports.enqueueSignedCommand(command);
    return { commandId: payload.commandId, status: "QUEUED" };
  }

  async acceptReceipt(input: {
    tenantId: string; deviceId: string; receipt: unknown; deviceSessionId: string;
  }): Promise<void> {
    const device = await this.ports.loadDevice(input.deviceId, input.tenantId);
    if (device.revoked) throw new Error("DEVICE_REVOKED");
    if (!(await this.ports.verifyDeviceReceipt(device, input.receipt)))
      throw new Error("INVALID_DEVICE_RECEIPT");
    await this.ports.appendImmutableAudit({
      eventId: randomUUID(), tenantId: input.tenantId, actorId: input.deviceSessionId,
      deviceId: device.id, action: "COMMAND_RECEIPT", outcome: "RECEIPT_VERIFIED",
      reason: "PLATFORM_RECEIPT_VERIFIED"
    });
  }
}
