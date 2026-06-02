'use client';

import {useEffect, useMemo, useRef, useState} from 'react';
import {
  Database,
  Eye,
  ChevronDown,
  History,
  Lock,
  RotateCcw,
  ScanLine,
  Search,
  Share2,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import {AppShell} from '@/components/app-shell';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import {Card, CardContent} from '@/components/ui/card';
import {Input} from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  deleteFile,
  getFileActivity,
  getFiles,
  restoreVersion,
  shareFile,
  subscribeFileLive,
  uploadSecureFile,
} from '@/lib/secure-files-api';
import {EnterpriseFileViewer} from '@/components/files/enterprise-file-viewer';
import {subscribeModuleSync} from '@/lib/module-sync-bus';
import {toast} from 'sonner';
import {getCurrentUser} from '@/lib/current-user';

const folderFilters = ['All', 'Ownership', 'Evidence', 'Contact', 'Guide'];

function toApiFolder(folder: string) {
  if (folder === 'Ownership') {
    return 'Ownership Proof';
  }
  if (folder === 'Contact') {
    return 'Contacts';
  }
  if (folder === 'Guide') {
    return 'Guides';
  }
  return folder;
}

export default function FilesActivityPage() {
  const user = getCurrentUser();
  const ownerName = user.fullName || 'Account owner';
  const [files, setFiles] = useState<any[]>([]);
  const [activity, setActivity] = useState<any[]>([]);
  const [live, setLive] = useState<any>(null);
  const [isActivityOpen, setIsActivityOpen] = useState(true);

  const [q, setQ] = useState('');
  const [folder, setFolder] = useState('All');

  const [uploadName, setUploadName] = useState('receipt.pdf');
  const [uploadFolder, setUploadFolder] = useState('Ownership Proof');
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<any | null>(null);
  const [shareDialogOpen, setShareDialogOpen] = useState(false);
  const [shareTargetId, setShareTargetId] = useState<string | null>(null);
  const [shareChannel, setShareChannel] = useState('email');
  const [shareDestination, setShareDestination] = useState('');
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  async function load() {
    const [fileData, activityData] = await Promise.all([
      getFiles(),
      getFileActivity(),
    ]);

    setFiles(fileData);
    setActivity(activityData);
  }

  async function upload(file?: File) {
    setUploading(true);
    try {
      const queuedName = file?.name ?? uploadName;
      const queuedMime = file?.type || guessMime(file?.name ?? uploadName);
      const queuedSizeBytes = file?.size ?? 2400000;
      const contentBase64 = file ? await readFileAsBase64(file) : undefined;

      await uploadSecureFile({
        name: queuedName,
        folder: uploadFolder,
        mimeType: queuedMime,
        sizeBytes: queuedSizeBytes,
        sensitivity: uploadFolder === 'Guides' ? 'LOW' : 'PRIVATE',
        ownerName,
        device: 'Web Dashboard',
        contentBase64,
      });
      await load();
    } finally {
      setUploading(false);
    }
  }

  async function handleQueueUploadSelection(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const selected = event.target.files?.[0];
    if (!selected) {
      return;
    }

    setUploadName(selected.name);
    await upload(selected);
    event.target.value = '';
  }

  async function handleShare(id: string) {
    setShareTargetId(id);
    setShareChannel('email');
    setShareDestination('');
    setShareDialogOpen(true);
  }

  async function submitShareDialog() {
    if (!shareTargetId) {
      return;
    }

    const channel = shareChannel.trim().toLowerCase();
    if (!['email', 'phone', 'whatsapp', 'telegram'].includes(channel)) {
      toast.error('Choose email, phone, WhatsApp, or Telegram.');
      return;
    }

    const destination = shareDestination.trim();
    if (!destination) {
      toast.error('Enter a destination before sharing.');
      return;
    }

    const shared = await shareFile(shareTargetId);

    const shareUrl =
      shared?.url ||
      shared?.shareUrl ||
      `${
        typeof window !== 'undefined' ? window.location.origin : ''
      }/files/${shareTargetId}`;
    const message = `Secure file share: ${shareUrl}`;

    if (channel === 'email') {
      window.open(
        `mailto:${encodeURIComponent(destination)}?subject=${encodeURIComponent(
          'Secure File Share',
        )}&body=${encodeURIComponent(message)}`,
      );
    } else if (channel === 'phone') {
      window.open(
        `sms:${encodeURIComponent(destination)}?body=${encodeURIComponent(
          message,
        )}`,
      );
    } else if (channel === 'whatsapp') {
      const wa = destination.replace(/\D/g, '');
      window.open(
        `https://wa.me/${wa}?text=${encodeURIComponent(message)}`,
        '_blank',
        'noopener,noreferrer',
      );
    } else if (channel === 'telegram') {
      window.open(
        `https://t.me/${encodeURIComponent(
          destination,
        )}?text=${encodeURIComponent(message)}`,
        '_blank',
        'noopener,noreferrer',
      );
    }

    await load();
    setShareDialogOpen(false);
    setShareTargetId(null);
  }

  async function handleRestore(id: string) {
    await restoreVersion(id);
    await load();
  }

  async function handleDelete(id: string) {
    const previousFiles = files;
    const removed = files.find(file => file.id === id);

    setFiles(current => current.filter(file => file.id !== id));

    if (removed) {
      setLive((current: any) => {
        if (!current) {
          return current;
        }

        const next = {...current};
        if (typeof next.total === 'number') {
          next.total = Math.max(0, next.total - 1);
        }
        if (removed.encrypted && typeof next.encrypted === 'number') {
          next.encrypted = Math.max(0, next.encrypted - 1);
        }
        if (
          String(removed.sensitivity || '').toUpperCase() === 'RESTRICTED' &&
          typeof next.restricted === 'number'
        ) {
          next.restricted = Math.max(0, next.restricted - 1);
        }
        return next;
      });
    }

    try {
      await deleteFile(id);
      await load();
    } catch {
      setFiles(previousFiles);
      await load();
    }
  }

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    const close = subscribeFileLive(data => setLive(data));
    return close;
  }, []);

  useEffect(() => {
    const close = subscribeModuleSync(event => {
      if (
        !['files', 'sharing', 'recovery', 'access-policy'].includes(event.topic)
      ) {
        return;
      }

      if (syncTimerRef.current) {
        return;
      }

      syncTimerRef.current = setTimeout(() => {
        syncTimerRef.current = null;
        void load();
      }, 350);
    });

    return () => {
      close();
      if (syncTimerRef.current) {
        clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      void load();
    }, 30000);

    return () => {
      window.clearInterval(timer);
    };
  }, []);

  const stats = useMemo(
    () => ({
      total: live?.total ?? files.length,
      encrypted: live?.encrypted ?? files.filter(f => f.encrypted).length,
      restricted:
        live?.restricted ??
        files.filter(f => String(f.sensitivity).toUpperCase() === 'RESTRICTED')
          .length,
      recentUploads:
        live?.recentUploads ??
        activity.filter(a => a.action === 'FILE_UPLOADED').length,
      failedScans:
        live?.failedScans ??
        activity.filter(
          a => a.action === 'MALWARE_SCAN_COMPLETED' && a.result === 'FAILED',
        ).length,
    }),
    [activity, files, live],
  );

  const visibleFiles = useMemo(() => {
    const normalizedFolder = folder === 'All' ? 'All' : toApiFolder(folder);
    const needle = q.trim().toLowerCase();

    return files.filter(file => {
      const matchesFolder =
        normalizedFolder === 'All' ||
        String(file.folder ?? '') === normalizedFolder;
      if (!matchesFolder) {
        return false;
      }

      if (!needle) {
        return true;
      }

      const searchable = [
        file.name,
        file.folder,
        file.ownerName,
        file.mimeType,
        file.sensitivity,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return searchable.includes(needle);
    });
  }, [files, folder, q]);

  function openViewer(file: any) {
    setSelectedFile(file);
    setViewerOpen(true);
  }

  return (
    <AppShell
      backgroundClassName="bg-slate-950 text-white"
      contentClassName="mx-auto max-w-7xl space-y-6 p-4 md:p-8">
      <Hero />

      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard label="Total Files" value={stats.total} />
        <StatCard label="Encrypted" value={stats.encrypted} />
        <StatCard label="Restricted" value={stats.restricted} />
        <StatCard label="Recent Uploads" value={stats.recentUploads} />
        <StatCard label="Failed Scans" value={stats.failedScans} danger />
      </div>

      <section className="grid gap-6 xl:grid-cols-[0.75fr_1.45fr]">
        <Card className="rounded-3xl border-white/10 bg-white/4 text-white">
          <CardContent className="p-5">
            <h2 className="text-xl font-black">Quick Upload</h2>

            <p className="mt-2 text-sm leading-6 text-slate-400">
              Uploads are encrypted, scanned, versioned, and attached to a
              device or recovery case server-side.
            </p>

            <div className="mt-5 space-y-3">
              <Input
                value={uploadName}
                onChange={e => setUploadName(e.target.value)}
                className="h-12 rounded-2xl border-slate-800 bg-white text-black placeholder:text-slate-500"
                placeholder="receipt.pdf"
              />

              <Select value={uploadFolder} onValueChange={setUploadFolder}>
                <SelectTrigger className="h-12 rounded-2xl border-slate-800 bg-[#050918] text-white">
                  <SelectValue placeholder="Select upload folder" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Ownership Proof">Ownership</SelectItem>
                  <SelectItem value="Evidence">Evidence</SelectItem>
                  <SelectItem value="Contacts">Contact</SelectItem>
                  <SelectItem value="Guides">Guide</SelectItem>
                </SelectContent>
              </Select>

              <Button
                onClick={() => fileInputRef.current?.click()}
                className="h-12 w-full rounded-2xl bg-indigo-500 font-black hover:bg-indigo-400"
                disabled={uploading}>
                <UploadCloud className="mr-2 h-4 w-4" />
                {uploading ? 'Queuing...' : 'Queue Upload'}
              </Button>

              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                aria-label="Attach file for upload"
                title="Attach file for upload"
                onChange={event => void handleQueueUploadSelection(event)}
              />
            </div>

            <div className="mt-6 grid gap-3">
              {folderFilters.map(item => (
                <button
                  key={item}
                  type="button"
                  onClick={() => setFolder(item)}
                  className={`w-full rounded-2xl border px-4 py-3 text-left transition ${
                    folder === item
                      ? 'border-indigo-400 bg-indigo-500 text-white'
                      : 'border-slate-800 bg-slate-900 text-slate-200 hover:bg-slate-800'
                  }`}>
                  {item}
                </button>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card className="rounded-3xl border-white/10 bg-white/4 text-white">
          <CardContent className="p-5">
            <div className="flex flex-col items-start gap-4">
              <h2 className="text-xl font-black">Secure Library</h2>

              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
                <div className="relative w-full sm:w-auto">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                  <Input
                    value={q}
                    onChange={e => setQ(e.target.value)}
                    placeholder="Search files..."
                    className="h-10 w-full rounded-2xl border-slate-800 bg-white pl-10 text-black placeholder:text-slate-500 sm:w-72"
                  />
                </div>

                <Select value={folder} onValueChange={setFolder}>
                  <SelectTrigger className="h-10 w-full rounded-2xl border-slate-800 bg-[#050918] text-white sm:w-56">
                    <SelectValue placeholder="All" />
                  </SelectTrigger>
                  <SelectContent className="min-w-56 rounded-2xl border-slate-800 bg-[#050918] text-white">
                    {folderFilters.map(item => (
                      <SelectItem key={item} value={item} className="min-h-10">
                        {item}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="mt-5 overflow-x-auto rounded-2xl border border-white/10">
              <table className="w-full min-w-225 text-left text-sm">
                <thead>
                  <tr className="bg-white/5 text-slate-300">
                    <th className="px-4 py-3">File</th>
                    <th className="px-4 py-3">Folder</th>
                    <th className="px-4 py-3">Size</th>
                    <th className="px-4 py-3">Modified</th>
                    <th className="px-4 py-3">Security</th>
                    <th className="px-4 py-3">Actions</th>
                  </tr>
                </thead>

                <tbody>
                  {visibleFiles.map(file => (
                    <FileRow
                      key={file.id}
                      file={file}
                      onPreview={() => openViewer(file)}
                      onShare={() => void handleShare(file.id)}
                      onRestore={() => void handleRestore(file.id)}
                      onDelete={() => void handleDelete(file.id)}
                    />
                  ))}

                  {visibleFiles.length === 0 ? (
                    <tr>
                      <td className="px-4 py-6 text-slate-400" colSpan={6}>
                        No files found.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </section>

      <RecentActivity
        activity={activity}
        isActivityOpen={isActivityOpen}
        setIsActivityOpen={setIsActivityOpen}
      />

      <EnterpriseFileViewer
        open={viewerOpen}
        file={selectedFile}
        onOpenChange={setViewerOpen}
        onShare={file => void handleShare(file.id)}
        onRestore={file => void handleRestore(file.id)}
      />

      <Dialog open={shareDialogOpen} onOpenChange={setShareDialogOpen}>
        <DialogContent className="max-w-lg rounded-2xl border border-slate-700 bg-slate-950 text-white">
          <DialogHeader>
            <DialogTitle>Share Secure File</DialogTitle>
          </DialogHeader>

          <div className="mt-3 space-y-3">
            <Select value={shareChannel} onValueChange={setShareChannel}>
              <SelectTrigger className="h-11 rounded-xl border-slate-700 bg-slate-900 text-white">
                <SelectValue placeholder="Choose channel" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="email">Email</SelectItem>
                <SelectItem value="phone">Phone (SMS)</SelectItem>
                <SelectItem value="whatsapp">WhatsApp</SelectItem>
                <SelectItem value="telegram">Telegram</SelectItem>
              </SelectContent>
            </Select>

            <Input
              value={shareDestination}
              onChange={event => setShareDestination(event.target.value)}
              placeholder={
                shareChannel === 'email'
                  ? 'recipient@example.com'
                  : shareChannel === 'phone'
                  ? '+15551234567'
                  : shareChannel === 'whatsapp'
                  ? 'Country code + number'
                  : 'telegram_username'
              }
              className="h-11 rounded-xl border-slate-700 bg-slate-900 text-white placeholder:text-slate-500"
            />

            <div className="mt-2 flex justify-end gap-3">
              <Button
                type="button"
                variant="outline"
                className="border-slate-600 bg-slate-900 text-white"
                onClick={() => setShareDialogOpen(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                className="bg-indigo-500 hover:bg-indigo-400"
                onClick={() => void submitShareDialog()}>
                Share
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

function Hero() {
  return (
    <header className="rounded-4xl border border-white/10 bg-linear-to-br from-indigo-950 via-slate-900 to-cyan-950 p-6 md:p-8">
      <p className="text-sm font-bold uppercase tracking-[0.2em] text-indigo-200">
        Encrypted Cloud Files
      </p>

      <h1 className="mt-3 text-3xl font-black md:text-5xl">Activity Log</h1>

      <p className="mt-3 max-w-3xl text-slate-300">
        Store ownership proof, claim documents, evidence bundles, recovery
        exports, and shared data-room files with encryption, scan history,
        versioning, and audit controls.
      </p>
    </header>
  );
}

function FileRow({
  file,
  onPreview,
  onShare,
  onRestore,
  onDelete,
}: {
  file: any;
  onPreview: () => void;
  onShare: () => void;
  onRestore: () => void;
  onDelete: () => void;
}) {
  return (
    <tr className="border-t border-white/10">
      <td className="px-4 py-4">
        <div>
          <p className="font-semibold text-white">{file.name}</p>
          <p className="text-xs text-slate-500">
            {file.mimeType} · {file.ownerName}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {file.encrypted ? (
              <MiniBadge
                icon={<Lock className="h-3.5 w-3.5" />}
                label="Encrypted"
              />
            ) : null}
            {file.scanned ? (
              <MiniBadge
                icon={<ScanLine className="h-3.5 w-3.5" />}
                label="Scanned"
              />
            ) : null}
            {file.versioned ? (
              <MiniBadge
                icon={<History className="h-3.5 w-3.5" />}
                label="Versioned"
              />
            ) : null}
            {file.shared ? (
              <MiniBadge
                icon={<Share2 className="h-3.5 w-3.5" />}
                label="Shared"
              />
            ) : null}
          </div>
        </div>
      </td>

      <td className="px-4 py-4 text-slate-300">{file.folder}</td>
      <td className="px-4 py-4 text-slate-300">
        {formatBytes(file.sizeBytes)}
      </td>
      <td className="px-4 py-4 text-slate-300">
        {new Date(file.updatedAt).toLocaleString()}
      </td>
      <td className="px-4 py-4">
        <SensitivityBadge value={file.sensitivity} />
      </td>

      <td className="px-4 py-4">
        <div className="flex flex-wrap gap-2">
          <IconButton title="View file" onClick={onPreview}>
            <Eye className="h-4 w-4" />
          </IconButton>

          <IconButton title="Share file" onClick={onShare}>
            <Share2 className="h-4 w-4" />
          </IconButton>

          <IconButton title="Refresh file" onClick={onRestore}>
            <RotateCcw className="h-4 w-4" />
          </IconButton>

          <IconButton title="Delete file" onClick={onDelete} danger>
            <Trash2 className="h-4 w-4" />
          </IconButton>
        </div>
      </td>
    </tr>
  );
}

function RecentActivity({
  activity,
  isActivityOpen,
  setIsActivityOpen,
}: {
  activity: any[];
  isActivityOpen: boolean;
  setIsActivityOpen: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  return (
    <Card className="rounded-3xl border-white/10 bg-white/4 text-white">
      <CardContent className="p-5">
        <button
          type="button"
          onClick={() => setIsActivityOpen(current => !current)}
          className="mb-4 flex w-full items-center justify-between gap-3 text-left">
          <div className="flex items-center gap-3">
            <Database className="h-5 w-5 text-cyan-300" />
            <div>
              <p className="text-lg font-black">Recent File Activity</p>
              <p className="text-sm text-slate-400">
                Audit-ready file operations with actor, result, device, and IP.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-slate-400">
            <p className="text-xs uppercase tracking-[0.2em]">
              {activity.length} items
            </p>
            <ChevronDown
              className={`h-4 w-4 transition-transform ${
                isActivityOpen ? 'rotate-180' : ''
              }`}
            />
          </div>
        </button>

        {isActivityOpen ? (
          <div className="space-y-3">
            {activity.map(item => (
              <div
                key={item.id}
                className="rounded-2xl border border-white/10 bg-slate-950/70 p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-white">
                      {humanize(item.action)}
                    </p>
                    <p className="text-sm text-slate-400">
                      {item.actorName} · {item.file?.name ?? 'System event'}
                    </p>
                    {item.metadata?.actorEmail ? (
                      <p className="text-xs text-slate-500">
                        {item.metadata.actorEmail}
                      </p>
                    ) : null}
                    <p className="text-xs text-slate-500">
                      IP: {item.ipAddress ?? 'N/A'} · Device:{' '}
                      {item.device ?? 'N/A'}
                    </p>
                  </div>

                  <div className="text-right">
                    <ResultBadge value={item.result} />
                    <p className="mt-2 text-xs text-slate-500">
                      {new Date(item.createdAt).toLocaleString()}
                    </p>
                  </div>
                </div>
              </div>
            ))}

            {activity.length === 0 ? (
              <p className="rounded-2xl border border-white/10 bg-slate-950/70 p-4 text-sm text-slate-400">
                No activity recorded yet.
              </p>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

async function readFileAsBase64(file: File) {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';

  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }

  return btoa(binary);
}

function StatCard({
  label,
  value,
  danger,
}: {
  label: string;
  value: string | number;
  danger?: boolean;
}) {
  return (
    <Card className="border-white/10 bg-white/4 text-white">
      <CardContent className="p-4">
        <p className="text-xs uppercase tracking-wider text-slate-400">
          {label}
        </p>
        <p
          className={`mt-1 text-2xl font-black ${
            danger ? 'text-rose-300' : 'text-cyan-200'
          }`}>
          {value}
        </p>
      </CardContent>
    </Card>
  );
}

function SensitivityBadge({value}: {value: string}) {
  const normalized = value?.toUpperCase();

  if (normalized === 'RESTRICTED') {
    return (
      <Badge className="border-rose-500/40 bg-rose-500/10 text-rose-100">
        Restricted
      </Badge>
    );
  }

  if (normalized === 'LOW') {
    return (
      <Badge className="border-emerald-500/40 bg-emerald-500/10 text-emerald-100">
        Low
      </Badge>
    );
  }

  return (
    <Badge className="border-slate-500/40 bg-slate-500/10 text-slate-100">
      Private
    </Badge>
  );
}

function ResultBadge({value}: {value: string}) {
  return value === 'SUCCESS' ? (
    <Badge className="border-emerald-500/40 bg-emerald-500/10 text-emerald-100">
      Success
    </Badge>
  ) : (
    <Badge className="border-rose-500/40 bg-rose-500/10 text-rose-100">
      Failed
    </Badge>
  );
}

function MiniBadge({icon, label}: {icon: React.ReactNode; label: string}) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/5 px-2 py-0.5 text-xs text-slate-200">
      {icon}
      {label}
    </span>
  );
}

function IconButton({
  children,
  title,
  onClick,
  danger,
}: {
  children: React.ReactNode;
  title: string;
  onClick?: () => void;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={`inline-flex h-9 w-9 items-center justify-center rounded-lg border transition ${
        danger
          ? 'border-rose-500/40 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20'
          : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
      }`}>
      {children}
    </button>
  );
}

function formatBytes(bytes: number) {
  if (!bytes) {
    return '0 B';
  }

  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));

  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${sizes[i]}`;
}

function guessMime(name: string) {
  const lower = name.toLowerCase();

  if (lower.endsWith('.pdf')) {
    return 'application/pdf';
  }
  if (lower.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  if (lower.endsWith('.csv')) {
    return 'text/csv';
  }
  if (lower.endsWith('.zip')) {
    return 'application/zip';
  }

  return 'application/octet-stream';
}

function humanize(value: string) {
  return value
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/\b\w/g, char => char.toUpperCase());
}
