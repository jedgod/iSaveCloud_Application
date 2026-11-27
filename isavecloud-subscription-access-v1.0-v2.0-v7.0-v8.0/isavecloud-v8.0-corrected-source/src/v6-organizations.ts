import { Prisma, type PrismaClient } from '@prisma/client';
import type { Principal } from './access.js';
export async function addMember(db:PrismaClient,p:Principal,newUserId:string,role:'admin'|'member',key:string){
 if(!['owner','admin'].includes(p.role))throw Error('FORBIDDEN');
 if(!newUserId||newUserId.length>200||!/^[A-Za-z0-9_-]{16,128}$/.test(key))throw Error('INVALID_INPUT');
 return db.$transaction(async tx=>{
  await tx.$queryRaw`SELECT "id" FROM "Subscription" WHERE "tenantId"=${p.tenantId} FOR UPDATE`;
  const organization=await tx.organization.findUnique({where:{tenantId:p.tenantId}});
  if(!organization||organization.suspended)throw Error('ORG_UNAVAILABLE');
  const existing=await tx.organizationMember.findUnique({where:{tenantId_userId:{tenantId:p.tenantId,userId:newUserId}}});
  if(existing)return {memberId:existing.id,replayed:true};
  const count=await tx.organizationMember.count({where:{tenantId:p.tenantId,status:'active'}});
  if(count>=organization.seatLimit)throw Error('SEAT_LIMIT_EXCEEDED');
  const member=await tx.organizationMember.create({data:{tenantId:p.tenantId,userId:newUserId,role,status:'active'}});
  await tx.accessAudit.create({data:{tenantId:p.tenantId,actorId:p.userId,feature:'organization.member.add',decision:'allow',reason:'SEAT_ASSIGNED'}});
  return {memberId:member.id,replayed:false};
 },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
}
export async function removeMember(db:PrismaClient,p:Principal,userId:string){
 if(p.role!=='owner'&&p.role!=='admin')throw Error('FORBIDDEN');
 return db.$transaction(async tx=>{
  await tx.$queryRaw`SELECT "id" FROM "Subscription" WHERE "tenantId"=${p.tenantId} FOR UPDATE`;
  const target=await tx.organizationMember.findUnique({where:{tenantId_userId:{tenantId:p.tenantId,userId}}});
  if(!target||target.status!=='active')throw Error('MEMBER_NOT_FOUND');
  if(target.role==='owner'){
   if(p.role!=='owner')throw Error('FORBIDDEN');
   const owners=await tx.organizationMember.count({where:{tenantId:p.tenantId,role:'owner',status:'active'}});
   if(owners<=1)throw Error('LAST_OWNER_PROTECTED');
  }
  await tx.organizationMember.update({where:{id:target.id},data:{status:'removed'}});
  return {removed:true};
 },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
}
