"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Shell, PageTitle, Card } from "@/components/shell";
import { devicesApi } from "@/lib/services";
export default function Devices(){const qc=useQueryClient(); const q=useQuery({queryKey:["devices"],queryFn:devicesApi.list}); const revoke=useMutation({mutationFn:devicesApi.revoke,onSuccess:()=>qc.invalidateQueries({queryKey:["devices"]})}); return <Shell><PageTitle title="Devices" subtitle="Review trusted devices and revoke suspicious sessions."/><Card><div className="divide-y">{q.data?.map(d=><div key={d.id} className="flex justify-between py-3"><div><b>{d.name}</b><p className="text-sm text-slate-500">{d.platform} • {d.trusted?"Trusted":"Untrusted"}</p></div><button onClick={()=>revoke.mutate(d.id)} className="rounded-lg bg-red-50 px-3 text-red-700">Revoke</button></div>)}</div></Card></Shell>}
