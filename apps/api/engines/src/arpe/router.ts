import { Router } from "express";
import { ArpeService } from "./service";

export function createArpeRouter(s:ArpeService, requireAuth:any) {
  const r=Router();
  r.post("/:deviceId/enrollment/start",requireAuth,async(req:any,res:any,next:any)=>{try{const a=req.auth;res.status(202).json(await s.beginEnrollment({actorId:a.userId,tenantId:a.tenantId,deviceId:req.params.deviceId,ownerProof:req.body.ownerProof}));}catch(e){next(e);}});
  r.post("/:deviceId/enrollment/complete",requireAuth,async(req:any,res:any,next:any)=>{try{const a=req.auth;await s.completeEnrollment({actorId:a.userId,tenantId:a.tenantId,deviceId:req.params.deviceId,proof:req.body.proof,attestation:req.body.attestation});res.json({status:"MANAGED_ACTIVE"});}catch(e){next(e);}});
  r.post("/:deviceId/anti-reset/enable",requireAuth,async(req:any,res:any,next:any)=>{try{const a=req.auth;res.status(202).json(await s.applyAntiResetPolicy({actorId:a.userId,tenantId:a.tenantId,deviceId:req.params.deviceId}));}catch(e){next(e);}});
  r.post("/:deviceId/reset-recovery",requireAuth,async(req:any,res:any,next:any)=>{try{const a=req.auth;res.status(202).json(await s.recoverAfterReset({actorId:a.userId,tenantId:a.tenantId,deviceId:req.params.deviceId,ownerProof:req.body.ownerProof,newEnrollmentProof:req.body.newEnrollmentProof,newAttestation:req.body.newAttestation}));}catch(e){next(e);}});
  return r;
}
