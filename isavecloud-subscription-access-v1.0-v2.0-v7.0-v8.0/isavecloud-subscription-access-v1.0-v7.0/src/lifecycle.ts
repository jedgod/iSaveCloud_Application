import type {PrismaClient} from '@prisma/client';
import {policies,type Plan} from './policy.js';
export function effectiveEntitlement(plan:string,status:string,periodEnd:Date|null,feature:keyof typeof policies.free,now=new Date()){
 if(!(plan in policies)||status!=='active'||(periodEnd!==null&&periodEnd<=now))return 0;
 return policies[plan as Plan][feature];
}
// Downgrades do not delete devices, backups, or recovery evidence. Block NEW allocations
// when current usage exceeds the new limit; use a separate audited remediation workflow.
export async function subscriptionSnapshot(db:PrismaClient,tenantId:string){
 const [subscription,devices]=await Promise.all([db.subscription.findUnique({where:{tenantId}}),db.registeredDevice.count({where:{tenantId,status:'active'}})]);
 const limit=subscription?effectiveEntitlement(subscription.plan,subscription.status,subscription.currentPeriodEnd,'devices.register'):0;
 return {subscription,activeDevices:devices,deviceLimit:limit,overLimit:limit!==null&&devices>limit};
}
