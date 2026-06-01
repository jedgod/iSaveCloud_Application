"use client";

import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { uploadBrowserFile } from "../../lib/upload-file";

export default function FilesPage() {
  const [files, setFiles] = useState<any[]>([]);
  const [message, setMessage] = useState("");

  async function load() {
    setFiles(await api.files.list());
  }

  useEffect(() => {
    load().catch(() => setMessage("Please sign in first."));
  }, []);

  async function onUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setMessage("Uploading...");
    await uploadBrowserFile(file);
    setMessage("Upload complete.");
    await load();
  }

  return (
    <main className="min-h-screen bg-slate-100 p-8">
      <h1 className="text-3xl font-bold">Files / Cloud Drive</h1>
      <input type="file" onChange={onUpload} className="mt-6 rounded-xl bg-white p-4 shadow" />
      {message && <p className="mt-4">{message}</p>}

      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {files.map((file) => (
          <div key={file.id} className="rounded-2xl bg-white p-5 shadow">
            <h2 className="font-semibold">{file.name}</h2>
            <p className="text-sm text-slate-500">{file.mimeType}</p>
            <p className="text-sm text-slate-500">{file.status}</p>
            <button
              onClick={async () => {
                const result = await api.files.downloadUrl(file.id);
                window.open(result.downloadUrl, "_blank");
              }}
              className="mt-3 rounded-xl bg-slate-900 px-4 py-2 text-white"
            >
              Download
            </button>
          </div>
        ))}
      </div>
    </main>
  );
}
