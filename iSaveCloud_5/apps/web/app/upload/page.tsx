"use client";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Shell, PageTitle, Card } from "@/components/shell";
import { filesApi } from "@/lib/services";
export default function Upload(){ const [file,setFile]=useState<File|null>(null); const qc=useQueryClient(); const up=useMutation({mutationFn:(f:File)=>filesApi.upload(f),onSuccess:()=>{toast.success("Upload complete");qc.invalidateQueries({queryKey:["files"]});setFile(null)}}); return <Shell><PageTitle title="Upload Center" subtitle="Upload through presigned storage URLs."/><Card><input type="file" onChange={e=>setFile(e.target.files?.[0]??null)} className="block w-full rounded-xl border p-5"/><button disabled={!file||up.isPending} onClick={()=>file&&up.mutate(file)} className="mt-4 rounded-xl bg-blue-600 px-5 py-3 font-bold text-white disabled:opacity-50">{up.isPending?"Uploading...":"Upload File"}</button></Card></Shell>}
