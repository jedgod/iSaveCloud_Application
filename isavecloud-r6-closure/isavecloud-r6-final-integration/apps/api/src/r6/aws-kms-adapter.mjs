// npm install @aws-sdk/client-kms in the existing API workspace after review.
import { KMSClient, SignCommand, VerifyCommand } from '@aws-sdk/client-kms';
export function awsKmsAdapter({keyId,region}) {
 if(!keyId||!region) throw Error('KMS key/region not configured');
 const client=new KMSClient({region});
 return {
  keyId,algorithm:'ECDSA_SHA_256',
  async sign(message){
   const r=await client.send(new SignCommand({KeyId:keyId,Message:message,MessageType:'RAW',SigningAlgorithm:'ECDSA_SHA_256'}));
   if(!r.Signature)throw Error('missing KMS signature');return Buffer.from(r.Signature);
  },
  async verify(message,signature){
   const r=await client.send(new VerifyCommand({KeyId:keyId,Message:message,Signature:signature,MessageType:'RAW',SigningAlgorithm:'ECDSA_SHA_256'}));
   return r.SignatureValid===true;
  }
 };
}
