import { Prisma, PrismaClient } from '@prisma/client';
import { entitlement, policies, type Feature, type Plan } from './policy.js';
const db = new PrismaClient();
export { db };
export type Principal = { userId: string; tenantId: string; role: 'owner'|'admin'|'member' };
export async function authorize(p: Principal, feature: Feature, amount = 1, period = 'lifetime') {
  if (!Number.isSafeInteger(amount) || amount < 1) throw new Error('INVALID_AMOUNT');
  return db.$transaction(async tx => {
    // Serialize all quota checks for a tenant on the subscription row.
    await tx.$executeRaw`INSERT INTO "Subscription" ("id","tenantId","plan","status","version","updatedAt") VALUES (gen_random_uuid(), ${p.tenantId}, 'free', 'active', 1, NOW()) ON CONFLICT ("tenantId") DO NOTHING`;
    const rows = await tx.$queryRaw<Array<{plan:string,status:string,currentPeriodEnd:Date|null}>>`SELECT "plan", "status", "currentPeriodEnd" FROM "Subscription" WHERE "tenantId"=${p.tenantId} FOR UPDATE`;
    const sub = rows[0];
    let reason = 'ALLOW';
    let allowed = true;
    if (!sub || sub.status !== 'active' || (sub.currentPeriodEnd && sub.currentPeriodEnd < new Date())) { allowed = false; reason = 'SUBSCRIPTION_INACTIVE'; }
    else if (!(sub.plan in policies)) { allowed = false; reason = 'UNKNOWN_PLAN'; }
    const limit = allowed ? entitlement(sub.plan as Plan, feature) : 0;
    if (allowed && limit === 0) { allowed = false; reason = 'FEATURE_DISABLED'; }
    if (allowed && limit !== null) {
      const usage = await tx.usageCounter.findUnique({where:{tenantId_feature_period:{tenantId:p.tenantId,feature,period}}});
      if ((usage?.count ?? 0) + amount > limit!) { allowed = false; reason = 'QUOTA_EXCEEDED'; }
    }
    if (allowed) await tx.usageCounter.upsert({where:{tenantId_feature_period:{tenantId:p.tenantId,feature,period}},create:{tenantId:p.tenantId,feature,period,count:amount},update:{count:{increment:amount}}});
    await tx.accessAudit.create({data:{tenantId:p.tenantId,actorId:p.userId,feature,decision:allowed?'allow':'deny',reason}});
    return {allowed,reason,limit};
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, maxWait: 5000, timeout: 10000 });
}
