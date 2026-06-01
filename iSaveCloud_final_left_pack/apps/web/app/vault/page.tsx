"use client";

import { useEffect, useState } from "react";
import { api } from "../../lib/api";

export default function VaultPage() {
  const [items, setItems] = useState<any[]>([]);
  const [title, setTitle] = useState("");
  const [secret, setSecret] = useState("");
  const [unlocked, setUnlocked] = useState<any[]>([]);

  async function load() {
    setItems(await api.vault.list());
  }

  useEffect(() => {
    load().catch(() => {});
  }, []);

  async function create() {
    await api.vault.create({ title, category: "Secure Note", secret });
    setTitle("");
    setSecret("");
    await load();
  }

  async function unlock() {
    setUnlocked(await api.vault.unlock("1234"));
  }

  return (
    <main className="min-h-screen bg-slate-950 p-8 text-white">
      <h1 className="text-3xl font-bold">Secure Vault</h1>
      <div className="mt-6 rounded-3xl bg-white/10 p-6">
        <input placeholder="Title" className="w-full rounded-xl bg-white/10 p-3" value={title} onChange={(e) => setTitle(e.target.value)} />
        <textarea placeholder="Secret" className="mt-3 w-full rounded-xl bg-white/10 p-3" value={secret} onChange={(e) => setSecret(e.target.value)} />
        <button onClick={create} className="mt-3 rounded-xl bg-blue-500 px-5 py-3">Encrypt & Save</button>
        <button onClick={unlock} className="ml-3 mt-3 rounded-xl bg-emerald-500 px-5 py-3">Unlock Vault</button>
      </div>

      <h2 className="mt-8 text-xl font-semibold">Locked Items</h2>
      {items.map((item) => <div key={item.id} className="mt-3 rounded-xl bg-white/10 p-4">{item.title}</div>)}

      {unlocked.length > 0 && <h2 className="mt-8 text-xl font-semibold">Unlocked</h2>}
      {unlocked.map((item) => <div key={item.id} className="mt-3 rounded-xl bg-white/10 p-4">{item.title}: {item.secret}</div>)}
    </main>
  );
}
