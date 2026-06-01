"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Shell, PageTitle, Card } from "@/components/shell";
import { sharingApi } from "@/lib/services";
export default function Sharing(){const [fileId,setFileId]=useState(""); const qc=useQueryClient(); const q=useQuery({queryKey:["shares"],queryFn:sharingApi.list}); const create=useMutation({mutationFn:()=>sharingApi.create({fileId,expiresInDays:7}),onSuccess:()=>{qc.invalidateQueries({queryKey:["shares"]});toast.success("Share link created")}}); return <Shell><PageTitle title="Shared Links" subtitle="Create and manage expiring share links."/><Card><div className="flex gap-3"><input value={fileId} onChange={e=>setFileId(e.target.value)} placeholder="File ID" className="flex-1 rounded-xl border p-3"/><button onClick={()=>create.mutate()} className="rounded-xl bg-blue-600 px-4 text-white">Create 7-day Link</button></div></Card><Card className="mt-5"><div className="divide-y">{q.data?.map(l=><div key={l.id} className="py-3"><b>{l.fileName}</b><p className="text-sm text-blue-700">{l.url}</p></div>)}</div></Card></Shell>}
