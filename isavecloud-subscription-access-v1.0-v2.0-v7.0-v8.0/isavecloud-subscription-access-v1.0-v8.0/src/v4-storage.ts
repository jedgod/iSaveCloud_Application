import { Prisma, type PrismaClient } from '@prisma/client';
import type { Principal } from './access.js';
import { entitlement, policies, type Plan } from './policy.js';
export type StorageReservation = {reservationId:string;bytes:string;expiresAt:string};
export async function reserveStorage(db:PrismaClient,p:Principal,bytes:bigint,key:string):Promise<StorageReservation>{
 if(bytes<=0n || bytes>10_000_000_000_000n || !/^[A-Za-z0-9_-]{16,128}$/.test(key))throw Error('INVALID_REQUEST');
 return db.$transaction(async tx=>{
  const locked=await tx.$queryRaw<Array<{plan:string;status:string;currentPeriodEnd:Date|null}>>`SELECT "plan","status","currentPeriodEnd" FROM "Subscription" WHERE "tenantId"=${p.tenantId} FOR UPDATE`;
  const sub=locked[0]; if(!sub||sub.status!=='active'||(sub.currentPeriodEnd&&sub.currentPeriodEnd<=new Date())||!(sub.plan in policies))throw Error('SUBSCRIPTION_INACTIVE');
  const existing=await tx.storageReservation.findUnique({where:{tenantId_key:{tenantId:p.tenantId,key}}});
  if(existing){if(existing.bytes!==bytes)throw Error('IDEMPOTENCY_CONFLICT');return {reservationId:existing.id,bytes:existing.bytes.toString(),expiresAt:existing.expiresAt.toISOString()};}
  const used=await tx.storageObject.aggregate({_sum:{bytes:true},where:{tenantId:p.tenantId,status:'active'}});
  const outstanding=await tx.storageReservation.aggregate({_sum:{bytes:true},where:{tenantId:p.tenantId,status:'pending',expiresAt:{gt:new Date()}}});
  const limit=entitlement(sub.plan as Plan,'storage.bytes');
  if(limit!==null&&(used._sum.bytes??0n)+(outstanding._sum.bytes??0n)+bytes>BigInt(limit))throw Error('STORAGE_QUOTA_EXCEEDED');
  const created=await tx.storageReservation.create({data:{tenantId:p.tenantId,key,bytes,expiresAt:new Date(Date.now()+15*60_000)}});
  return {reservationId:created.id,bytes:bytes.toString(),expiresAt:created.expiresAt.toISOString()};
 },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
}
// Call only after verifying the object exists in trusted object storage, is encrypted, and belongs to this tenant.
// The caller must verify the actual object size against the reservation before committing.
export async function finalizeStorage(db:PrismaClient,p:Principal,reservationId:string,objectKey:string,actualBytes:bigint){
 if(!objectKey.startsWith(`tenants/${p.tenantId}/`)||actualBytes<=0n)throw Error('INVALID_OBJECT');
 return db.$transaction(async tx=>{
  await tx.$queryRaw`SELECT "id" FROM "Subscription" WHERE "tenantId"=${p.tenantId} FOR UPDATE`;
  const r=await tx.storageReservation.findFirst({where:{id:reservationId,tenantId:p.tenantId}});
  if(!r||r.status!=='pending'||r.expiresAt<=new Date()||r.bytes!==actualBytes)throw Error('RESERVATION_INVALID');
  const obj=await tx.storageObject.create({data:{tenantId:p.tenantId,objectKey,bytes:actualBytes,status:'active'}});
  await tx.storageReservation.update({where:{id:r.id},data:{status:'committed'}});
  return {objectId:obj.id};
 },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
}
