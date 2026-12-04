import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import type { BillingPort, VerifiedIdentity } from './types.js';
import { checkEntitlement } from '../v7-gateway.js';
import { features, policies, type Feature, type Plan } from '../policy.js';
export type AuthMiddleware = RequestHandler & { __verifiedSession?: true };
const checkout=z.object({plan:z.enum(['plus','premium','enterprise']),requestId:z.string().uuid()}).strict();
const feature=z.object({feature:z.enum(features as [Feature,...Feature[]]),period:z.string().regex(/^[a-zA-Z0-9:_-]{1,80}$/)});
export function subscriptionRouter(deps:{db:PrismaClient; billing:BillingPort; authenticate:RequestHandler; identity:(res:import('express').Response)=>VerifiedIdentity}){
 const r=Router();r.use(deps.authenticate);
 r.get('/me',async(_req,res)=>{try{const p=deps.identity(res);const [sub,org]=await Promise.all([deps.db.subscription.findUnique({where:{tenantId:p.tenantId}}),deps.db.organization.findUnique({where:{tenantId:p.tenantId}})]);if(!org||org.suspended)return res.status(403).json({error:'TENANT_DISABLED'});return res.json({plan:sub?.plan??'free',status:sub?.status??'inactive',periodEnd:sub?.currentPeriodEnd,features:sub?.plan&&sub.plan in policies?policies[sub.plan as Plan]:policies.free});}catch{return res.status(503).json({error:'SUBSCRIPTION_UNAVAILABLE'});}});
 r.get('/entitlements',async(req,res)=>{const parsed=feature.safeParse(req.query);if(!parsed.success)return res.status(400).json({error:'INVALID_QUERY'});try{return res.json(await checkEntitlement(deps.db,deps.identity(res),parsed.data.feature,parsed.data.period));}catch{return res.status(503).json({error:'ENTITLEMENT_UNAVAILABLE'});}});
 r.post('/checkout',async(req,res)=>{const parsed=checkout.safeParse(req.body);if(!parsed.success)return res.status(400).json({error:'INVALID_REQUEST'});const p=deps.identity(res);if(p.role!=='owner'&&p.role!=='admin')return res.status(403).json({error:'INSUFFICIENT_ROLE'});try{const member=await deps.db.organizationMember.findUnique({where:{tenantId_userId:{tenantId:p.tenantId,userId:p.userId}}});if(!member||member.status!=='active'||member.role!==p.role)return res.status(403).json({error:'MEMBERSHIP_INVALID'});const result=await deps.billing.createCheckout({tenantId:p.tenantId,userId:p.userId,...parsed.data});return res.status(201).json(result);}catch{return res.status(503).json({error:'CHECKOUT_UNAVAILABLE'});}});
 r.post('/portal',async(_req,res)=>{const p=deps.identity(res);if(p.role!=='owner'&&p.role!=='admin')return res.status(403).json({error:'INSUFFICIENT_ROLE'});try{const member=await deps.db.organizationMember.findUnique({where:{tenantId_userId:{tenantId:p.tenantId,userId:p.userId}}});if(!member||member.status!=='active'||member.role!==p.role)return res.status(403).json({error:'MEMBERSHIP_INVALID'});return res.json(await deps.billing.createPortal(p.tenantId,p.userId));}catch{return res.status(503).json({error:'PORTAL_UNAVAILABLE'});}});
 return r;
}
