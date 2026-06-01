import * as SecureStore from "expo-secure-store";
export const API_BASE = process.env.EXPO_PUBLIC_API_BASE_URL ?? "http://10.0.2.2:4000/api";
const ACCESS="accessToken"; const REFRESH="refreshToken";
export async function setTokens(accessToken:string, refreshToken:string){ await SecureStore.setItemAsync(ACCESS,accessToken); await SecureStore.setItemAsync(REFRESH,refreshToken); }
export async function clearTokens(){ await SecureStore.deleteItemAsync(ACCESS); await SecureStore.deleteItemAsync(REFRESH); }
async function getAccess(){ return SecureStore.getItemAsync(ACCESS); }
async function getRefresh(){ return SecureStore.getItemAsync(REFRESH); }
export async function apiRequest<T>(path:string, options:RequestInit={}, retry=true):Promise<T>{
 const headers:any={"Content-Type":"application/json", ...(options.headers as any)}; const token=await getAccess(); if(token) headers.Authorization=`Bearer ${token}`;
 const res=await fetch(`${API_BASE}${path}`,{...options,headers});
 if(res.status===401 && retry){ const refreshToken=await getRefresh(); if(refreshToken){ const rr=await fetch(`${API_BASE}/auth/refresh`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({refreshToken})}); if(rr.ok){ const d=await rr.json(); await setTokens(d.accessToken,d.refreshToken); return apiRequest<T>(path,options,false); } } await clearTokens(); }
 const text=await res.text(); const payload=text?JSON.parse(text):null; if(!res.ok) throw new Error(payload?.message??"Request failed"); return payload as T;
}
export const api={ get:<T>(p:string)=>apiRequest<T>(p), post:<T>(p:string,b?:unknown)=>apiRequest<T>(p,{method:"POST",body:b?JSON.stringify(b):undefined}), patch:<T>(p:string,b?:unknown)=>apiRequest<T>(p,{method:"PATCH",body:b?JSON.stringify(b):undefined}), delete:<T>(p:string)=>apiRequest<T>(p,{method:"DELETE"}) };
