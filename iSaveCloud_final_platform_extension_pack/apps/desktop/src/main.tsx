import React from 'react';
import { createRoot } from 'react-dom/client';
import { Cloud, FolderSync, ShieldCheck, UploadCloud } from 'lucide-react';
import './styles.css';

function App() {
  return (
    <main className="shell">
      <section className="hero">
        <div className="brand"><Cloud /><strong>iSaveCloud Desktop</strong></div>
        <h1>Secure folder sync for Windows, macOS, and Linux</h1>
        <p>Sync local folders with zero-knowledge encryption, offline cache, conflict detection, and background uploads.</p>
      </section>
      <section className="grid">
        <Card icon={<FolderSync />} title="Folder Sync" text="Bidirectional sync between device and cloud." />
        <Card icon={<UploadCloud />} title="Background Upload" text="Chunked upload queue with retry and priority." />
        <Card icon={<ShieldCheck />} title="Zero Knowledge" text="Encrypt files locally before upload." />
      </section>
      <section className="panel">
        <h2>Sync Status</h2>
        <div className="status">Idle — choose a folder to begin syncing.</div>
        <button>Select Sync Folder</button>
      </section>
    </main>
  );
}
function Card({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return <article className="card"><div className="icon">{icon}</div><h3>{title}</h3><p>{text}</p></article>;
}
createRoot(document.getElementById('root')!).render(<App />);
