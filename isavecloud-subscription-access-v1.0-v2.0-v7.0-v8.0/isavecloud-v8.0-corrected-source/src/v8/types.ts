import type { Principal } from '../access.js';
export type VerifiedIdentity = Principal & { sessionId: string };
export type SessionResolver = (token: string) => Promise<VerifiedIdentity | null>;
export type CheckoutIntent = { tenantId: string; userId: string; plan: 'plus'|'premium'|'enterprise'; requestId: string };
export type CheckoutResult = { redirectUrl: string; providerSessionId: string };
export type BillingPort = {
 createCheckout(intent: CheckoutIntent): Promise<CheckoutResult>;
 createPortal(tenantId: string, userId: string): Promise<{redirectUrl:string}>;
};
