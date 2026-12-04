import type { PrismaClient } from '@prisma/client';
import type { Principal } from './access.js';
export type RecoveryAction='view_evidence'|'download_ownership_proof'|'locate'|'lost_mode'|'remote_lock'|'remote_wipe'|'police_report';
export function recoveryDecision(input:{action:RecoveryAction;isSameDevice:boolean;deviceOwned:boolean;strongAuth:boolean;explicitConsent:boolean;platformSupported:boolean;subscriptionActive:boolean}){
 const {action,isSameDevice,deviceOwned,strongAuth,explicitConsent,platformSupported,subscriptionActive}=input;
 if(!deviceOwned)return {allowed:false,reason:'DEVICE_NOT_OWNED'};
 if(action==='view_evidence'||action==='download_ownership_proof')return {allowed:true,reason:'ESSENTIAL_ACCESS'};
 if(!subscriptionActive)return {allowed:false,reason:'SUBSCRIPTION_INACTIVE'};
 if(!strongAuth)return {allowed:false,reason:'STEP_UP_REQUIRED'};
 if(!platformSupported)return {allowed:false,reason:'PLATFORM_UNSUPPORTED'};
 if(isSameDevice&&['lost_mode','remote_lock','remote_wipe'].includes(action))return {allowed:false,reason:'SELF_DEVICE_ACTION_FORBIDDEN'};
 if(['remote_lock','remote_wipe','lost_mode'].includes(action)&&!explicitConsent)return {allowed:false,reason:'CONSENT_REQUIRED'};
 // Platform device-management privileges must be checked again by the trusted command executor.
 return {allowed:true,reason:'AUTHORIZED_PENDING_PLATFORM_CHECK'};
}
export async function authorizeRecovery(db:PrismaClient,p:Principal,deviceId:string,action:RecoveryAction,flags:Omit<Parameters<typeof recoveryDecision>[0],'action'|'deviceOwned'|'subscriptionActive'>){
 const device=await db.registeredDevice.findFirst({where:{id:deviceId,tenantId:p.tenantId,ownerId:p.userId,status:'active'}});
 const sub=await db.subscription.findUnique({where:{tenantId:p.tenantId}});
 const decision=recoveryDecision({...flags,action,deviceOwned:!!device,subscriptionActive:!!sub&&sub.status==='active'&&(!sub.currentPeriodEnd||sub.currentPeriodEnd>new Date())});
 await db.accessAudit.create({data:{tenantId:p.tenantId,actorId:p.userId,feature:`recovery.${action}`,decision:decision.allowed?'allow':'deny',reason:decision.reason}});
 return decision;
}
