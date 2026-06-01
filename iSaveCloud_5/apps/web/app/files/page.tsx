"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Shell, PageTitle, Card } from "@/components/shell";
import { filesApi } from "@/lib/services";
export default function Files(){ const qc=useQueryClient(); const q=useQuery({queryKey:["files"],queryFn:filesApi.list}); const del=useMutation({mutationFn:filesApi.remove,onSuccess:()=>{qc.invalidateQueries({queryKey:["files"]});toast.success("Moved to trash");}}); return <Shell><PageTitle title="Files / Cloud Drive" subtitle="Browse, download, remove and organize cloud files."/><Card><div className="divide-y">{q.data?.map(f=><div key={f.id} className="flex items-center justify-between py-3"><div><b>{f.name}</b><p className="text-sm text-slate-500">{f.type} {f.size?`• ${(f.size/1024).toFixed(1)} KB`:""}</p></div><div className="flex gap-2"><a className="rounded-lg border px-3 py-2 text-sm" href={filesApi.downloadUrl(f.id)}>Download</a><button onClick={()=>del.mutate(f.id)} className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">Delete</button></div></div>)}</div></Card></Shell> }
