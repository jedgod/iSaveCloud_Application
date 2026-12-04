import { randomUUID } from "node:crypto";
import { ArpePorts, SignalType } from "./types";
import { canEnableAntiReset } from "./policy";

export class ArpeService {
  constructor(private ports: ArpePorts, private policyVersion = "ARPE-2.0") {}

  async beginEnrollment(i:{actorId:string;tenantId:string;deviceId:string;ownerProof:unknown}) {
    if (!(await this.ports.verifyFreshStepUp(i.actorId,"MANAGED_DEVICE_ENROLLMENT"))) throw Error("FRESH_STEP_UP_REQUIRED");
    const d = await this.ports.loadDevice(i.tenantId,i.deviceId);
    if (d.ownerId !== i.actorId) throw Error("OWNER_MISMATCH");
    if (!(await this.ports.verifyOwner(i.actorId,i.tenantId,i.deviceId,i.ownerProof))) throw Error("OWNERSHIP_VERIFICATION_FAILED");
    await this.ports.updateTrustState(i.tenantId,i.deviceId,"OWNERSHIP_VERIFIED");
    const challengeId = randomUUID();
    await this.ports.appendImmutableAudit({tenantId:i.tenantId,deviceId:i.deviceId,actorId:i.actorId,event:"ARPE_ENROLLMENT_STARTED",outcome:"OWNERSHIP_VERIFIED",detail:challengeId});
    await this.ports.enqueuePlatformEnrollment(d,challengeId);
    await this.ports.updateTrustState(i.tenantId,i.deviceId,"ENROLLMENT_PENDING");
    return {challengeId,status:"ENROLLMENT_PENDING" as const};
  }

  async completeEnrollment(i:{actorId:string;tenantId:string;deviceId:string;proof:unknown;attestation:unknown}) {
    const d = await this.ports.loadDevice(i.tenantId,i.deviceId);
    if (d.ownerId !== i.actorId) throw Error("OWNER_MISMATCH");
    if (!(await this.ports.verifyEnrollmentProof(d,i.proof))) throw Error("INVALID_ENROLLMENT_PROOF");
    if (!(await this.ports.verifyPlatformAttestation(d,i.attestation))) throw Error("ATTESTATION_FAILED");
    await this.ports.updateTrustState(i.tenantId,i.deviceId,"MANAGED_ACTIVE");
    await this.ports.appendImmutableAudit({tenantId:i.tenantId,deviceId:i.deviceId,actorId:i.actorId,event:"ARPE_ENROLLMENT_COMPLETED",outcome:"MANAGED_ACTIVE",detail:"Fresh platform proof verified"});
  }

  async applyAntiResetPolicy(i:{actorId:string;tenantId:string;deviceId:string}) {
    if (!(await this.ports.verifyFreshStepUp(i.actorId,"ANTI_RESET_POLICY"))) throw Error("FRESH_STEP_UP_REQUIRED");
    const d = await this.ports.loadDevice(i.tenantId,i.deviceId);
    if (d.ownerId !== i.actorId) throw Error("OWNER_MISMATCH");
    const decision = canEnableAntiReset(d);
    if (!decision.allowed) throw Error(decision.reason);
    await this.ports.enqueuePlatformPolicy(d,this.policyVersion);
    await this.ports.appendImmutableAudit({tenantId:i.tenantId,deviceId:i.deviceId,actorId:i.actorId,event:"ARPE_POLICY_QUEUED",outcome:"PENDING_PLATFORM_ACK",detail:this.policyVersion});
    return {status:"POLICY_QUEUED_NOT_CONFIRMED"};
  }

  async reportSignal(i:{tenantId:string;deviceId:string;signal:SignalType;confidence:"LOW"|"MEDIUM"|"HIGH";evidenceDigest:string}) {
    const d = await this.ports.loadDevice(i.tenantId,i.deviceId);
    await this.ports.recordSignal(i);
    if (!["MANAGEMENT_REMOVED","RESET_SUSPECTED","ATTESTATION_FAILED"].includes(i.signal)) return;
    await this.ports.revokeDeviceCredentials(i.tenantId,i.deviceId,d.trustGeneration);
    await this.ports.preserveBackupRetention(i.tenantId,i.deviceId);
    await this.ports.updateTrustState(i.tenantId,i.deviceId,"QUARANTINED");
    await this.ports.appendImmutableAudit({tenantId:i.tenantId,deviceId:i.deviceId,actorId:"SYSTEM",event:"ARPE_SECURITY_SIGNAL",outcome:"QUARANTINED",detail:`${i.signal}:${i.confidence}:${i.evidenceDigest}`});
    await this.ports.sendOwnerNotice(i.tenantId,i.deviceId,"DEVICE_RESET_OR_TAMPER_SUSPECTED");
  }

  async recoverAfterReset(i:{actorId:string;tenantId:string;deviceId:string;ownerProof:unknown;newEnrollmentProof:unknown;newAttestation:unknown}) {
    if (!(await this.ports.verifyFreshStepUp(i.actorId,"RESET_RECOVERY"))) throw Error("FRESH_STEP_UP_REQUIRED");
    const d = await this.ports.loadDevice(i.tenantId,i.deviceId);
    if (d.ownerId !== i.actorId) throw Error("OWNER_MISMATCH");
    if (!(await this.ports.verifyOwner(i.actorId,i.tenantId,i.deviceId,i.ownerProof))) throw Error("OWNER_VERIFICATION_FAILED");
    if (!(await this.ports.verifyR6R7Recovery(i.actorId,i.tenantId,i.deviceId))) throw Error("R6_R7_RECOVERY_AUTHORIZATION_REQUIRED");
    if (!(await this.ports.verifyEnrollmentProof(d,i.newEnrollmentProof))) throw Error("FRESH_ENROLLMENT_REQUIRED");
    if (!(await this.ports.verifyPlatformAttestation(d,i.newAttestation))) throw Error("FRESH_ATTESTATION_REQUIRED");
    const generation = d.trustGeneration + 1;
    await this.ports.revokeDeviceCredentials(i.tenantId,i.deviceId,d.trustGeneration);
    await this.ports.preserveBackupRetention(i.tenantId,i.deviceId);
    // Do not clear stolen status as a side effect of recovery.
    await this.ports.updateTrustState(i.tenantId,i.deviceId,d.stolen ? "STOLEN" : "REENROLLMENT_PENDING",generation);
    await this.ports.appendImmutableAudit({tenantId:i.tenantId,deviceId:i.deviceId,actorId:i.actorId,event:"ARPE_RESET_RECOVERY_VERIFIED",outcome:"REENROLLMENT_PENDING",detail:`generation=${generation};stolen=${d.stolen}`});
    return {trustGeneration:generation,status:"REENROLLMENT_PENDING" as const};
  }
}
