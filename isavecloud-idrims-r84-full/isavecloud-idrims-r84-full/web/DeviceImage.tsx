'use client';
import {useEffect,useState} from 'react';
export function DeviceImage({deviceId,category='unknown'}:{deviceId:string;category?:string}){
 const safe=['android','iphone','tablet','laptop','desktop'].includes(category)?category:'unknown';
 const fallback=`/device-assets/${safe}.svg`;
 const [result,setResult]=useState<{id:string;url:string}|null>(null);
 useEffect(()=>{const c=new AbortController();fetch(`/api/devices/${encodeURIComponent(deviceId)}/image`,{signal:c.signal,credentials:'same-origin'}).then(r=>{if(!r.ok)throw Error();return r.json()}).then(v=>{if(/^[a-zA-Z0-9_-]+\.(png|webp|jpg|svg)$/.test(v.assetKey))setResult({id:deviceId,url:v.kind==='generic'?`/device-assets/${v.assetKey}`:`/api/device-catalog/assets/${v.assetKey}`})}).catch(()=>{});return()=>c.abort()},[deviceId]);
 return <img className="h-24 w-24 object-contain" src={result?.id===deviceId?result.url:fallback} alt="Representative device illustration" onError={e=>{if(e.currentTarget.getAttribute('src')!==fallback)e.currentTarget.src=fallback}}/>;
}
