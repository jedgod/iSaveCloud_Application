"use client";
import { FormEvent, useState } from "react";
import { toast } from "sonner";
import { useLogin, useRegister } from "@/lib/auth";
export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const [name,setName]=useState(""); const [email,setEmail]=useState(""); const [password,setPassword]=useState("");
  const login=useLogin(); const register=useRegister();
  async function submit(e: FormEvent) { e.preventDefault(); try { if(mode==="login") await login.mutateAsync({email,password}); else await register.mutateAsync({name,email,password}); } catch(err:any){ toast.error(err.message ?? "Authentication failed"); } }
  return <form onSubmit={submit} className="space-y-4 w-full max-w-md rounded-3xl bg-white p-8 shadow-xl border">
    <div><h1 className="text-3xl font-black">{mode==="login"?"Welcome back":"Create account"}</h1><p className="text-slate-500">Access your secure cloud drive and vault.</p></div>
    {mode==="register" && <input value={name} onChange={e=>setName(e.target.value)} placeholder="Full name" className="w-full rounded-xl border p-3" required />}
    <input value={email} onChange={e=>setEmail(e.target.value)} placeholder="Email" type="email" className="w-full rounded-xl border p-3" required />
    <input value={password} onChange={e=>setPassword(e.target.value)} placeholder="Password" type="password" className="w-full rounded-xl border p-3" required />
    <button disabled={login.isPending||register.isPending} className="w-full rounded-xl bg-blue-600 p-3 font-bold text-white disabled:opacity-50">{mode==="login"?"Sign in":"Create account"}</button>
  </form>;
}
