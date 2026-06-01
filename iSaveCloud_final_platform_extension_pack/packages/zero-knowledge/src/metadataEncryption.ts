export async function encryptMetadata(metadata:Record<string,unknown>,key:CryptoKey){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const encoded=new TextEncoder().encode(JSON.stringify(metadata));
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,encoded);
  return {iv:Array.from(iv),cipherText:Array.from(new Uint8Array(cipher))};
}
export async function decryptMetadata(payload:{iv:number[];cipherText:number[]},key:CryptoKey){
  const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(payload.iv)},key,new Uint8Array(payload.cipherText));
  return JSON.parse(new TextDecoder().decode(plain));
}
