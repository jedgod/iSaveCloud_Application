import type { PrismaClient } from '@prisma/client';
import { policies, type Feature, type Plan } from './policy.js';
import type { Principal } from './access.js';
export type Decision={allowed:boolean;reason:string;limit:number|null;used:number};
export async function checkEntitlement(db:PrismaClient,p:Principal,feature:Feature,period:string):Promise<Decision>{
 if(!(feature in policies.free)||!period||period.length>80)throw Error('INVALID_FEATURE');
 const [org,member,sub]=await Promise.all([
  db.organization.findUnique({where:{tenantId:p.tenantId}}),
  db.organizationMember.findUnique({where:{tenantId_userId:{tenantId:p.tenantId,userId:p.userId}}}),
  db.subscription.findUnique({where:{tenantId:p.tenantId}})
 ]);
 const limit=sub&&sub.plan in policies?policies[sub.plan as Plan][feature]:0;
 let reason='ALLOW';
 if(!org||org.suspended||!member||member.status!=='active'||member.role!==p.role)reason='TENANT_MEMBERSHIP_INVALID';
 else if(!sub||sub.status!=='active'||(sub.currentPeriodEnd&&sub.currentPeriodEnd<=new Date()))reason='SUBSCRIPTION_INACTIVE';
 else if(!(sub.plan in policies))reason='UNKNOWN_PLAN';
 else if(limit===0)reason='FEATURE_DISABLED';
 const usage=await db.usageCounter.findUnique({where:{tenantId_feature_period:{tenantId:p.tenantId,feature,period}}});
 const used=usage?.count??0;
 if(reason==='ALLOW'&&limit!==null&&used>=limit)reason='QUOTA_EXCEEDED';
 return {allowed:reason==='ALLOW',reason,limit,used};
}
// A read-only preflight check is never a substitute for atomic enforcement inside a business transaction.
