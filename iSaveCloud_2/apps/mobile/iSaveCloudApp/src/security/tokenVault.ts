const vault=new Map<string,string>(); export const tokenVault={set:(k:string,v:string)=>vault.set(k,v),get:(k:string)=>vault.get(k),clear:()=>vault.clear()};
