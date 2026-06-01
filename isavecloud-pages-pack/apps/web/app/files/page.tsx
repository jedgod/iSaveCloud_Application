'use client';

import React, {useMemo, useState} from 'react';
import {ProtectedRoute} from '../../components/protected-route';

type CloudFile = {name: string; type: string; size: string; owner: string; modified: string; sensitivity: 'Low' | 'Private' | 'Restricted'; folder: string};

const files: CloudFile[] = [
  {name: 'Phone purchase receipt.pdf', type: 'PDF', size: '2.4 MB', owner: 'Jerry Diabor', modified: 'Today 9:41 AM', sensitivity: 'Private', folder: 'Ownership Proof'},
  {name: 'Carrier insurance claim.docx', type: 'DOCX', size: '684 KB', owner: 'Jerry Diabor', modified: 'Yesterday', sensitivity: 'Restricted', folder: 'Insurance'},
  {name: 'Device photos.zip', type: 'ZIP', size: '42 MB', owner: 'Jerry Diabor', modified: 'May 20, 2026', sensitivity: 'Private', folder: 'Evidence'},
  {name: 'Family contact backup.csv', type: 'CSV', size: '1.1 MB', owner: 'Jerry Diabor', modified: 'May 18, 2026', sensitivity: 'Restricted', folder: 'Contacts'},
  {name: 'Public setup guide.pdf', type: 'PDF', size: '540 KB', owner: 'Support', modified: 'May 12, 2026', sensitivity: 'Low', folder: 'Guides'},
];

const folders = ['All', 'Ownership Proof', 'Insurance', 'Evidence', 'Contacts', 'Guides'];

export default function FilesPage(): React.JSX.Element {
  const [folder, setFolder] = useState('All');
  const [query, setQuery] = useState('');
  const [uploadName, setUploadName] = useState('');
  const [message, setMessage] = useState('');

  const visibleFiles = useMemo(() => {
    const needle = query.toLowerCase();
    return files.filter(file => (folder === 'All' || file.folder === folder) && [file.name, file.type, file.owner, file.folder, file.sensitivity].some(value => value.toLowerCase().includes(needle)));
  }, [folder, query]);

  function simulateUpload(): void {
    if (!uploadName.trim()) {
      setMessage('Enter a file name to simulate upload.');
      return;
    }
    setMessage(`${uploadName.trim()} queued for encrypted upload and malware scan.`);
    setUploadName('');
  }

  return (
    <ProtectedRoute>
      <main className="min-h-screen bg-slate-950 p-4 text-white md:p-8">
        <div className="mx-auto max-w-7xl space-y-6">
          <header className="rounded-[2rem] border border-white/10 bg-gradient-to-br from-indigo-950 via-slate-900 to-cyan-950 p-6 md:p-8">
            <p className="text-sm font-bold uppercase tracking-[0.2em] text-indigo-200">Encrypted Cloud Files</p>
            <h1 className="mt-3 text-3xl font-black md:text-5xl">Files</h1>
            <p className="mt-3 max-w-3xl text-slate-300">Store ownership proof, claim documents, evidence bundles, recovery exports, and shared data-room files with policy controls.</p>
          </header>

          <section className="grid gap-6 xl:grid-cols-[0.75fr_1.45fr]">
            <aside className="rounded-3xl border border-white/10 bg-white/[0.04] p-5">
              <h2 className="text-xl font-black">Quick Upload</h2>
              <p className="mt-2 text-sm leading-6 text-slate-400">Uploads should be encrypted, scanned, versioned, and attached to a device or case record server-side.</p>
              <div className="mt-5 space-y-3">
                <input value={uploadName} onChange={event => setUploadName(event.target.value)} placeholder="receipt.pdf" className="w-full rounded-2xl border border-white/10 bg-slate-950 px-4 py-3 text-sm outline-none focus:border-indigo-300" />
                <button type="button" onClick={simulateUpload} className="w-full rounded-2xl bg-indigo-500 px-5 py-3 text-sm font-black hover:bg-indigo-400">Queue Upload</button>
                {message ? <p className="rounded-2xl border border-white/10 bg-slate-950 p-3 text-sm text-slate-300">{message}</p> : null}
              </div>
              <div className="mt-6 grid gap-3">
                {folders.map(item => (
                  <button key={item} onClick={() => setFolder(item)} className={`rounded-2xl px-4 py-3 text-left text-sm font-bold ${folder === item ? 'bg-indigo-400 text-slate-950' : 'border border-white/10 bg-white/5 text-slate-300'}`}>{item}</button>
                ))}
              </div>
            </aside>

            <section className="rounded-3xl border border-white/10 bg-white/[0.04] p-5">
              <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
                <h2 className="text-xl font-black">Secure Library</h2>
                <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search files..." className="rounded-2xl border border-white/10 bg-slate-950 px-4 py-3 text-sm outline-none focus:border-indigo-300" />
              </div>
              <div className="mt-5 overflow-hidden rounded-2xl border border-white/10">
                <table className="w-full text-left text-sm">
                  <thead className="bg-white/5 text-slate-300"><tr><th className="px-4 py-3">Name</th><th className="px-4 py-3">Folder</th><th className="px-4 py-3">Size</th><th className="px-4 py-3">Modified</th><th className="px-4 py-3">Sensitivity</th></tr></thead>
                  <tbody className="divide-y divide-white/10">
                    {visibleFiles.map(file => <tr key={file.name}><td className="px-4 py-4 font-bold">{file.name}<p className="text-xs font-normal text-slate-500">{file.type} • {file.owner}</p></td><td className="px-4 py-4 text-slate-300">{file.folder}</td><td className="px-4 py-4 text-slate-300">{file.size}</td><td className="px-4 py-4 text-slate-300">{file.modified}</td><td className="px-4 py-4"><span className="rounded-full bg-white/10 px-3 py-1 text-xs font-bold text-slate-200">{file.sensitivity}</span></td></tr>)}
                  </tbody>
                </table>
              </div>
            </section>
          </section>
        </div>
      </main>
    </ProtectedRoute>
  );
}
