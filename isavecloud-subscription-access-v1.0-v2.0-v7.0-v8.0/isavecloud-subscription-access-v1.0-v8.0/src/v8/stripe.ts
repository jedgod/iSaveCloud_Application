import Stripe from 'stripe';
import type { BillingPort, CheckoutIntent, CheckoutResult } from './types.js';
export function stripePort(stripe: Stripe, config:{priceIds:Record<'plus'|'premium'|'enterprise',string>; successUrl:string; cancelUrl:string; portalReturnUrl:string; customerIdForTenant:(tenantId:string)=>Promise<string|null>}):BillingPort {
 return {
  async createCheckout(intent:CheckoutIntent):Promise<CheckoutResult>{
   const customer = await config.customerIdForTenant(intent.tenantId);
   const session=await stripe.checkout.sessions.create({mode:'subscription',...(customer?{customer}:{customer_creation:'always'}),line_items:[{price:config.priceIds[intent.plan],quantity:1}],success_url:config.successUrl,cancel_url:config.cancelUrl,client_reference_id:intent.tenantId,metadata:{tenantId:intent.tenantId,requestedBy:intent.userId},subscription_data:{metadata:{tenantId:intent.tenantId}}},{idempotencyKey:`isc-checkout-${intent.tenantId}-${intent.requestId}`});
   if(!session.url)throw new Error('CHECKOUT_URL_MISSING');
   return {redirectUrl:session.url,providerSessionId:session.id};
  },
  async createPortal(tenantId,userId){
   void userId;
   const customer=await config.customerIdForTenant(tenantId);
   if(!customer)throw new Error('BILLING_ACCOUNT_NOT_FOUND');
   const portal=await stripe.billingPortal.sessions.create({customer,return_url:config.portalReturnUrl});
   return {redirectUrl:portal.url};
  }
 };
}
