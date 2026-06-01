"use client";
import { useQuery } from "@tanstack/react-query";
import { Shell, PageTitle, Card } from "@/components/shell";
import { filesApi, devicesApi, billingApi, sharingApi } from "@/lib/services";
export default function Dashboard(){
 const files=useQuery({queryKey:["files"],queryFn:filesApi.list}); const devices=useQuery({queryKey:["devices"],queryFn:devicesApi.list}); const sub=useQuery({queryKey:["subscription"],queryFn:billingApi.subscription}); const links=useQuery({queryKey:["shares"],queryFn:sharingApi.list});
 return <Shell><PageTitle title="Dashboard" subtitle="Overview of storage, vault, devices and sharing."/><div className="grid grid-cols-4 gap-4"><Card><p className="text-sm text-slate-500">Files</p><b className="text-3xl">{files.data?.length??0}</b></Card><Card><p className="text-sm text-slate-500">Devices</p><b className="text-3xl">{devices.data?.length??0}</b></Card><Card><p className="text-sm text-slate-500">Plan</p><b className="text-3xl">{sub.data?.plan??"FREE"}</b></Card><Card><p className="text-sm text-slate-500">Shared Links</p><b className="text-3xl">{links.data?.length??0}</b></Card></div><Card className="mt-6"><h2 className="font-black text-xl">Recent files</h2><div className="mt-4 divide-y">{files.data?.slice(0,6).map(f=><div key={f.id} className="py-3 flex justify-between"><span>{f.name}</span><span className="text-slate-500">{f.type}</span></div>)}</div></Card></Shell>
}
