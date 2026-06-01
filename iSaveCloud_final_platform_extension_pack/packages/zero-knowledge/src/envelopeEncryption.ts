import { randomBytes } from './clientCrypto';
export async function encryptEnvelope(plainBytes:Uint8Array,userKey:CryptoKey){
  const fileKeyRaw=randomBytes(32);
  const fileKey=await crypto.subtle.importKey('raw',fileKeyRaw,'AES-GCM',true,['encrypt','decrypt']);
  const dataIv=randomBytes(12);
  const encryptedData=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:dataIv},fileKey,plainBytes));
  const keyIv=randomBytes(12);
  const encryptedFileKey=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:keyIv},userKey,fileKeyRaw));
  return {version:'zk-envelope-v1',dataIv:Array.from(dataIv),keyIv:Array.from(keyIv),encryptedFileKey:Array.from(encryptedFileKey),encryptedData};
}
export async function decryptEnvelope(payload:any,userKey:CryptoKey){
  const fileKeyRaw=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(payload.keyIv)},userKey,new Uint8Array(payload.encryptedFileKey)));
  const fileKey=await crypto.subtle.importKey('raw',fileKeyRaw,'AES-GCM',false,['decrypt']);
  return new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(payload.dataIv)},fileKey,payload.encryptedData));
}
