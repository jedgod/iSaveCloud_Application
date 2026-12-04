import crypto from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
export type MobileProvider = 'apple'|'google';
export type MobilePurchase = {provider:MobileProvider; tenantId:string; productId:string; transactionId:string; appAccountToken:string};
export type VerifiedPurchase = {valid:boolean; subscriptionId:string; productId:string; expiresAt:Date|null; revoked:boolean; environment:'production'|'sandbox'; accountToken:string};
export type StoreVerifier = (purchase:MobilePurchase)=>Promise<VerifiedPurchase>;
/** Caller MUST implement App Store Server API / Google Play Developer API verification with server credentials. */
export async function verifyMobilePurchase(db:PrismaClient, purchase:MobilePurchase, verify:StoreVerifier, allowedProducts:ReadonlySet<string>){
 if(!allowedProducts.has(purchase.productId)||!/^[-\w:.]{4,256}$/.test(purchase.transactionId))throw Error('INVALID_PURCHASE');
 const verified=await verify(purchase);
 if(!verified.valid||verified.revoked||verified.productId!==purchase.productId||verified.accountToken!==purchase.appAccountToken||!verified.expiresAt||verified.expiresAt<=new Date())throw Error('PURCHASE_NOT_ACTIVE');
 const expiresAt:Date=verified.expiresAt;
 // Bind an externally verified transaction to a tenant; never trust the client-provided entitlement.
 const digest=crypto.createHash('sha256').update(`${purchase.provider}:${verified.subscriptionId}`).digest('hex');
 return db.$transaction(async tx=>{
  const existing=await tx.mobilePurchaseBinding.findUnique({where:{provider_subscriptionHash:{provider:purchase.provider,subscriptionHash:digest}}});
  if(existing&&existing.tenantId!==purchase.tenantId)throw Error('PURCHASE_ALREADY_BOUND');
  return tx.mobilePurchaseBinding.upsert({where:{provider_subscriptionHash:{provider:purchase.provider,subscriptionHash:digest}},create:{provider:purchase.provider,subscriptionHash:digest,tenantId:purchase.tenantId,productId:purchase.productId,expiresAt},update:{expiresAt,productId:purchase.productId}});
 });
}
