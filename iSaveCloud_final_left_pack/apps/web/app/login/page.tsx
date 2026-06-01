"use client";

import { useState } from "react";
import { api } from "../../lib/api";
import { tokenStore } from "../../lib/token-store";

export default function LoginPage() {
  const [email, setEmail] = useState("demo@isavecloud.com");
  const [password, setPassword] = useState("Password123!");
  const [message, setMessage] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMessage("Signing in...");
    try {
      const result = await api.auth.login({ email, password });
      tokenStore.setTokens(result);
      setMessage("Signed in. Redirecting...");
      window.location.href = "/dashboard";
    } catch (err: any) {
      setMessage(err?.response?.data?.message || "Login failed");
    }
  }

  return (
    <main className="min-h-screen grid place-items-center bg-slate-950 text-white">
      <form onSubmit={submit} className="w-full max-w-md rounded-3xl bg-white/10 p-8 shadow-2xl">
        <h1 className="text-3xl font-bold">Sign in to iSaveCloud</h1>
        <p className="mt-2 text-slate-300">Access your files, vault, devices, and backups.</p>

        <label className="mt-6 block text-sm">Email</label>
        <input className="mt-2 w-full rounded-xl border border-white/20 bg-white/10 p-3" value={email} onChange={(e) => setEmail(e.target.value)} />

        <label className="mt-4 block text-sm">Password</label>
        <input type="password" className="mt-2 w-full rounded-xl border border-white/20 bg-white/10 p-3" value={password} onChange={(e) => setPassword(e.target.value)} />

        <button className="mt-6 w-full rounded-xl bg-blue-500 p-3 font-semibold hover:bg-blue-400">Sign In</button>
        {message && <p className="mt-4 text-sm text-slate-200">{message}</p>}
      </form>
    </main>
  );
}
