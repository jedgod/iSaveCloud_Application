"use client";

import { useEffect, useState } from "react";
import { api } from "../../lib/api";

export default function DashboardPage() {
  const [me, setMe] = useState<any>(null);
  const [health, setHealth] = useState<any>(null);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth({ ok: false }));
    api.auth.me().then(setMe).catch(() => setMe(null));
  }, []);

  return (
    <main className="min-h-screen bg-slate-100 p-8">
      <section className="rounded-3xl bg-white p-8 shadow">
        <h1 className="text-3xl font-bold">iSaveCloud Dashboard</h1>
        <p className="mt-2 text-slate-600">Backend connection: {health?.ok ? "Online" : "Offline"}</p>
        <p className="mt-2 text-slate-600">User: {me?.email || "Not signed in"}</p>
      </section>

      <section className="mt-6 grid gap-4 md:grid-cols-4">
        {["Files", "Vault", "Devices", "Billing"].map((item) => (
          <a key={item} href={`/${item.toLowerCase()}`} className="rounded-2xl bg-white p-6 shadow hover:shadow-lg">
            <h2 className="text-xl font-semibold">{item}</h2>
            <p className="mt-2 text-sm text-slate-500">Open {item} module</p>
          </a>
        ))}
      </section>
    </main>
  );
}
