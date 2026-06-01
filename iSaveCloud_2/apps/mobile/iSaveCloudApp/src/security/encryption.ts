export const encryptText=async(v:string)=>`encrypted:${btoa(v)}`; export const decryptText=async(v:string)=>v.replace('encrypted:','');
