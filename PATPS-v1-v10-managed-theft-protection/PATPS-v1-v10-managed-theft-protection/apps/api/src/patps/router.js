'use strict';
const {Router}=require('express');
const {requireAuth}=require('../middleware/auth');
const {pool}=require('../db');
const {createPatpsService}=require('./service');
const service=createPatpsService({pool});
const router=Router();
router.use(requireAuth);
function uid(req){const id=req.auth?.userId||req.user?.id;if(!id)throw Object.assign(new Error('Authentication required'),{status:401,code:'AUTH_REQUIRED'});return id;}
function endpoint(fn){return async(req,res)=>{try{return await fn(req,res)}catch(e){return res.status(e.status||503).json({error:e.status?e.message:'Security operation unavailable',code:e.code||'PATPS_ERROR'})}}}
router.get('/devices/:deviceId/patps/status',endpoint(async(req,res)=>res.json(await service.status({userId:uid(req),deviceId:req.params.deviceId}))));
router.post('/devices/:deviceId/patps/prevent-wipe',endpoint(async(req,res)=>res.status(202).json(await service.preventWipe({userId:uid(req),deviceId:req.params.deviceId,key:String(req.header('idempotency-key')||''),session:req}))));
router.post('/devices/:deviceId/patps/remote-wipe',endpoint(async(req,res)=>res.status(202).json(await service.remoteWipe({userId:uid(req),deviceId:req.params.deviceId,key:String(req.header('idempotency-key')||''),typedConfirmation:String(req.body?.typedConfirmation||''),recoveryCaseId:String(req.body?.recoveryCaseId||''),session:req}))));
module.exports=router;
