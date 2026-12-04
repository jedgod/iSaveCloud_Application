'use client';
import {useEffect,useState} from 'react';
type Dispute={id:string;status:string;created_at:string};
export default function DisputesPage(){
 const [items,setItems]=useState<Dispute[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 useEffect(()=>{let active=true;fetch('/api/staff/device-disputes',{credentials:'same-origin',cache:'no-store'})
  .then(async r=>{if(!r.ok)throw Error('Access denied or service unavailable');return r.json()})
  .then(d=>{if(active)setItems(d.items||[])})
  .catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[]);
 async function record(id:string,action:string){
  const reason=window.prompt(`Reason for ${action} (minimum 10 characters):`);
  if(!reason||reason.trim().length<10)return;
  setBusy(true);try{
   const r=await fetch(`/api/staff/device-disputes/${encodeURIComponent(id)}/actions`,{
    method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},
    // Integrate existing CSRF token mechanism at the Next.js proxy before enabling actions.
    body:JSON.stringify({action,reason})});
   if(!r.ok)throw Error('Action rejected');alert('Action recorded for review');
  }catch(e){setError(String(e))}finally{setBusy(false)}
 }
 return <main className="mx-auto max-w-5xl p-6"><h1 className="text-2xl font-semibold">Device Ownership Disputes</h1>
  <p>Staff-only review. No automatic ownership transfer.</p>
  {error&&<p role="alert">{error}</p>}
  <ul>{items.map(d=><li key={d.id} className="border-b py-4"><strong>{d.id}</strong> — {d.status} — {d.created_at}
   <div className="flex gap-3 mt-2">{['ASSIGN','REQUEST_EVIDENCE','RESOLVE','REJECT'].map(a=><button key={a} disabled={busy} onClick={()=>record(d.id,a)} className="rounded border p-2">{a}</button>)}</div>
  </li>)}</ul>
 </main>
}
