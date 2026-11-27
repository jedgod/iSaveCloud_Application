'use client';
import {useEffect,useState} from 'react';
type Status={management_mode?:string|null;status?:string};
export function ManagedTheftProtection({deviceId,deviceName,apiBase=''}:{deviceId:string;deviceName:string;apiBase?:string}){
 const [s,setS]=useState<Status>({}),[busy,setBusy]=useState(false),[typed,setTyped]=useState(''),[caseId,setCaseId]=useState(''),[show,setShow]=useState(false),[msg,setMsg]=useState('');
 async function refresh(){const r=await fetch(`${apiBase}/devices/${deviceId}/patps/status`,{credentials:'include'});if(r.ok)setS(await r.json())}
 useEffect(()=>{void refresh()},[deviceId]);
 async function send(path:string,body={}){setBusy(true);setMsg('');try{const r=await fetch(`${apiBase}/devices/${deviceId}/patps/${path}`,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json','Idempotency-Key':crypto.randomUUID()+crypto.randomUUID()},body:JSON.stringify(body)});const d=await r.json();if(!r.ok)throw Error(d.error||'Request denied');setMsg(`Request accepted: ${d.state}. Device execution is not yet confirmed.`)}catch(e){setMsg(e instanceof Error?e.message:'Request failed')}finally{setBusy(false)}}
 const eligible=s.status==='VERIFIED';
 return <section className="rounded-xl border border-slate-700 bg-slate-950 p-4 text-white space-y-3">
 <h2 className="font-semibold">Managed Theft Protection</h2><p className="text-sm text-slate-400">{deviceName} · {s.status||'Enrollment required'}</p>
 <div className="flex flex-wrap gap-3"><button disabled={!eligible||busy} onClick={()=>void send('prevent-wipe')} className="rounded bg-cyan-500 px-3 py-2 text-sm text-black disabled:opacity-40">Activate Prevent Wipe</button>
 <button disabled={!eligible||busy} onClick={()=>setShow(v=>!v)} className="rounded border border-red-500 px-3 py-2 text-sm text-red-300 disabled:opacity-40">Remote Wipe</button></div>
 {show&&<div className="space-y-2 rounded border border-red-900 p-3"><p className="text-sm">Type <b>WIPE {deviceName}</b> and provide the reviewed recovery case.</p>
 <input className="w-full rounded bg-slate-900 p-2" value={typed} onChange={e=>setTyped(e.target.value)} placeholder={`WIPE ${deviceName}`}/>
 <input className="w-full rounded bg-slate-900 p-2" value={caseId} onChange={e=>setCaseId(e.target.value)} placeholder="Recovery case ID"/>
 <button disabled={busy||typed!==`WIPE ${deviceName}`||!caseId} onClick={()=>void send('remote-wipe',{typedConfirmation:typed,recoveryCaseId:caseId})} className="rounded bg-red-600 px-3 py-2 disabled:opacity-40">Confirm Remote Wipe Request</button>
 <p className="text-xs text-red-300">Requires fresh step-up, verified backup and managed enrollment. Irreversible.</p></div>}
 {msg&&<p role="status" className="text-sm text-cyan-200">{msg}</p>}
 <p className="text-xs text-slate-500">Prevent Wipe restricts supported reset paths; it cannot guarantee prevention of every recovery or hardware reset path.</p></section>
}
