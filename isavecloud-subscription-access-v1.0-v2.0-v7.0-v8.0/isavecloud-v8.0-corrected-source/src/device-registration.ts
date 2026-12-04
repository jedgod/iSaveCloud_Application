import crypto from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { entitlement, policies, type Plan } from './policy.js';
import type { Principal } from './access.js';
export async function registerDevice(db:PrismaClient, p:Principal, input:{fingerprintHash:string;idempotencyKey:string}){
 if(!/^[a-f0-9]{64}$/.test(input.fingerprintHash)||!/^[a-zA-Z0-9_-]{16,128}$/.test(input.idempotencyKey))throw new Error('INVALID_INPUT');
 const requestHash=crypto.createHash('sha256').update(input.fingerprintHash).digest('hex');
 return db.$transaction(async tx=>{
  // The existing subscription row must be provisioned at tenant creation; no implicit creation.
  const rows=await tx.$queryRaw<Array<{plan:string;status:string;currentPeriodEnd:Date|null}>>`SELECT "plan","status","currentPeriodEnd" FROM "Subscription" WHERE "tenantId"=${p.tenantId} FOR UPDATE`;
  const sub=rows[0];if(!sub||sub.status!=='active'||(sub.currentPeriodEnd&&sub.currentPeriodEnd<=new Date())||!(sub.plan in policies))throw new Error('SUBSCRIPTION_INACTIVE');
  const prior=await tx.operationIdempotency.findUnique({where:{tenantId_key:{tenantId:p.tenantId,key:input.idempotencyKey}}});
  if(prior){if(prior.requestHash!==requestHash)throw new Error('IDEMPOTENCY_CONFLICT');return {deviceId:prior.resultId,replayed:true};}
  const existing=await tx.registeredDevice.findUnique({where:{tenantId_deviceFingerprintHash:{tenantId:p.tenantId,deviceFingerprintHash:input.fingerprintHash}}});
  if(existing){if(existing.status!=='active')throw new Error('DEVICE_REACTIVATION_REQUIRES_APPROVAL');return {deviceId:existing.id,replayed:true};}
  const max=entitlement(sub.plan as Plan,'devices.register');
  const count=await tx.registeredDevice.count({where:{tenantId:p.tenantId,status:'active'}});
  if(max!==null&&count>=max)throw new Error('DEVICE_LIMIT_EXCEEDED');
  const device=await tx.registeredDevice.create({data:{tenantId:p.tenantId,ownerId:p.userId,deviceFingerprintHash:input.fingerprintHash}});
  await tx.operationIdempotency.create({data:{tenantId:p.tenantId,key:input.idempotencyKey,requestHash,resultId:device.id}});
  await tx.accessAudit.create({data:{tenantId:p.tenantId,actorId:p.userId,feature:'devices.register',decision:'allow',reason:'DEVICE_REGISTERED'}});
  return {deviceId:device.id,replayed:false};
 },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,maxWait:5000,timeout:10000});
}
