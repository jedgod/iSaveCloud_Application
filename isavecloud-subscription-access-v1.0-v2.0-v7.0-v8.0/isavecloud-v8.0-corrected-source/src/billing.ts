import crypto from 'node:crypto';
import { Prisma, PrismaClient } from '@prisma/client';
import { policies, type Plan } from './policy.js';

export type ProviderState = {customerId:string; subscriptionId:string; plan:Plan; status:'active'|'past_due'|'canceled'|'expired'|'suspended'; periodEnd:Date|null};
export type ProviderAdapter = {retrieveSubscription:(subscriptionId:string)=>Promise<ProviderState>};
export function verifyStripeSignature(payload:Buffer, header:string|undefined, secret:string, nowSeconds=Math.floor(Date.now()/1000)) {
 if (!header || !secret) return false;
 const entries=header.split(',').map(v=>v.trim().split('='));
 const timestamp=entries.find(v=>v[0]==='t')?.[1];
 const signatures=entries.filter(v=>v[0]==='v1').map(v=>v[1]);
 if (!timestamp || !/^\d+$/.test(timestamp) || Math.abs(nowSeconds-Number(timestamp))>300) return false;
 const expected=crypto.createHmac('sha256',secret).update(`${timestamp}.`).update(payload).digest();
 return signatures.some(sig=> {if(!/^[a-f0-9]{64}$/i.test(sig||''))return false;const supplied=Buffer.from(sig,'hex');return crypto.timingSafeEqual(expected,supplied);});
}
export type BillingEventInput={id:string; type:string; data:{object:{id?:string;customer?:string}}};
// Trusted billing-account mapping is created only by a verified server-side checkout flow.
export async function reconcileBillingEvent(db:PrismaClient, event:BillingEventInput, raw:Buffer, adapter:ProviderAdapter) {
 if (!/^evt_[a-zA-Z0-9_]+$/.test(event.id)) throw new Error('INVALID_EVENT');
 const subscriptionId=event.data?.object?.id;
 const customerId=event.data?.object?.customer;
 if(!subscriptionId || !customerId) return {ignored:true,reason:'NO_SUBSCRIPTION_OBJECT'};
 const account=await db.billingAccount.findUnique({where:{provider_externalCustomerId:{provider:'stripe',externalCustomerId:customerId}}});
 if(!account || account.externalSubscriptionId!==subscriptionId) return {ignored:true,reason:'UNMAPPED_SUBSCRIPTION'};
 // Always read the current authoritative state: old events cannot roll a newer state backward.
 const state=await adapter.retrieveSubscription(subscriptionId);
 if(state.customerId!==customerId || state.subscriptionId!==subscriptionId || !(state.plan in policies))throw new Error('PROVIDER_MISMATCH');
 const hash=crypto.createHash('sha256').update(raw).digest('hex');
 return db.$transaction(async tx=>{
  const prior=await tx.billingInbox.findUnique({where:{provider_eventId:{provider:'stripe',eventId:event.id}}});
  if(prior){if(prior.payloadHash!==hash)throw new Error('EVENT_ID_COLLISION');return {duplicate:true};}
  await tx.billingInbox.create({data:{provider:'stripe',eventId:event.id,payloadHash:hash}});
  const locked=await tx.$queryRaw<Array<{plan:string;status:string}>>`SELECT "plan","status" FROM "Subscription" WHERE "tenantId"=${account.tenantId} FOR UPDATE`;
  const before=locked[0];
  if(!before)throw new Error('SUBSCRIPTION_NOT_PROVISIONED');
  await tx.subscription.update({where:{tenantId:account.tenantId},data:{plan:state.plan,status:state.status,currentPeriodEnd:state.periodEnd,version:{increment:1}}});
  await tx.subscriptionTransition.create({data:{tenantId:account.tenantId,provider:'stripe',eventId:event.id,fromPlan:before.plan,toPlan:state.plan,fromStatus:before.status,toStatus:state.status}});
  await tx.billingInbox.update({where:{provider_eventId:{provider:'stripe',eventId:event.id}},data:{processedAt:new Date()}});
  return {applied:true};
 },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
}
