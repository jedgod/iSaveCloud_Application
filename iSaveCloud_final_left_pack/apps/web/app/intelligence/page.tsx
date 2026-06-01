'use client';

import { useState } from 'react';
import { api } from '../../lib/api';

export default function IntelligencePage() {
  const [fileId, setFileId] = useState('');
  const [analysis, setAnalysis] = useState<any>(null);

  async function analyze() {
    const res = await api.raw.post(`/ai/files/${fileId}/analyze`);
    setAnalysis(res.data);
  }

  return (
    <main className="p-8 space-y-6">
      <div>
        <h1 className="text-3xl font-bold">File Intelligence</h1>
        <p>Run OCR, duplicate detection, smart tagging, and document summaries.</p>
      </div>

      <div className="flex gap-3">
        <input className="border rounded-xl px-4 py-3 w-full" placeholder="Enter file ID" value={fileId} onChange={(e) => setFileId(e.target.value)} />
        <button className="rounded-xl px-5 py-3 bg-black text-white" onClick={analyze}>Analyze</button>
      </div>

      {analysis && (
        <pre className="bg-slate-950 text-slate-100 rounded-2xl p-5 overflow-auto">
          {JSON.stringify(analysis, null, 2)}
        </pre>
      )}
    </main>
  );
}
