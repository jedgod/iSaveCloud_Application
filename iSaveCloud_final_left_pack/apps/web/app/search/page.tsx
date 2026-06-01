'use client';

import { useState } from 'react';
import { api } from '../../lib/api';

export default function SearchPage() {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<any[]>([]);

  async function runSearch() {
    const res = await api.raw.get(`/ai/search?q=${encodeURIComponent(q)}`);
    setResults(res.data);
  }

  return (
    <main className="p-8 space-y-6">
      <div>
        <h1 className="text-3xl font-bold">Smart Search</h1>
        <p className="text-muted-foreground">Search files by content, OCR text, tags, and summaries.</p>
      </div>

      <div className="flex gap-3">
        <input
          className="border rounded-xl px-4 py-3 w-full"
          placeholder="Search invoices, IDs, contracts, photos..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button className="rounded-xl px-5 py-3 bg-black text-white" onClick={runSearch}>
          Search
        </button>
      </div>

      <section className="grid gap-4">
        {results.map((r) => (
          <article key={r.fileId} className="border rounded-2xl p-5 shadow-sm">
            <h2 className="font-semibold">File: {r.fileId}</h2>
            <p className="text-sm mt-2">{r.summary}</p>
            <div className="flex gap-2 mt-3">
              {r.tags?.map((tag: string) => (
                <span key={tag} className="text-xs rounded-full border px-2 py-1">{tag}</span>
              ))}
            </div>
          </article>
        ))}
      </section>
    </main>
  );
}
