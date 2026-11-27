import type { PrismaClient } from '@prisma/client';
import type { VerifiedIdentity } from './types.js';
import type { Feature } from '../policy.js';
import { checkEntitlement } from '../v7-gateway.js';
/** Read-only preflight; mutation handlers MUST enforce quotas in their own DB transaction. */
export async function requireFeature(db:PrismaClient,identity:VerifiedIdentity,feature:Feature,period:string){
 const decision=await checkEntitlement(db,identity,feature,period);
 if(!decision.allowed)throw Object.assign(new Error(decision.reason),{status:403});
 return decision;
}
