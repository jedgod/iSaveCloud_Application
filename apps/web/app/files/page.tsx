'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import {
  Activity,
  Archive,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  Download,
  File,
  FileArchive,
  FileImage,
  FileLock2,
  FileSpreadsheet,
  FileText,
  Filter,
  FolderKey,
  Grid2X2,
  HardDrive,
  Link2,
  List,
  Loader2,
  LockKeyhole,
  MoreVertical,
  Plus,
  Search,
  Send,
  Share2,
  Shield,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {AppShell} from '@/components/app-shell';
import {Button} from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {Input} from '@/components/ui/input';
import {EnterpriseFileViewer} from '@/components/files/enterprise-file-viewer';
import {
  createFileFolder,
  deleteFile,
  fetchFileContent,
  getFileActivity,
  getFileFolders,
  getFileSummary,
  getFiles,
  requestSecureFiles,
  restoreVersion,
  scanSecureFiles,
  shareFile,
  subscribeFileLive,
  uploadSecureFile,
} from '@/lib/secure-files-api';
import {getCurrentUser} from '@/lib/current-user';
import {subscribeModuleSync} from '@/lib/module-sync-bus';
import {toast} from 'sonner';
import {useI18n} from '@/components/i18n-provider';

type SecureFile = {
  id: string;
  name: string;
  folder: string;
  mimeType: string;
  sizeBytes: number;
  ownerName: string;
  sensitivity: string;
  encrypted: boolean;
  scanned: boolean;
  versioned: boolean;
  shared: boolean;
  updatedAt: string;
};
type Summary = {
  total: number;
  encrypted: number;
  storageUsedBytes: number;
  storageLimitBytes: number;
  recentUploads: number;
  monthlyUploads: number;
  failedScans: number;
  securityScore: number;
  categoryBytes: Record<string, number>;
};

const emptySummary: Summary = {
  total: 0,
  encrypted: 0,
  storageUsedBytes: 0,
  storageLimitBytes: 3 * 1024 ** 3,
  recentUploads: 0,
  monthlyUploads: 0,
  failedScans: 0,
  securityScore: 100,
  categoryBytes: {},
};
const panel =
  'rounded-xl border border-[#17304f] bg-gradient-to-br from-[#0b1a2d] to-[#071321] shadow-[0_12px_34px_rgba(0,0,0,.22)]';
const inputClass =
  'h-11 w-full rounded-lg border border-[#294260] bg-[#050e1a] px-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-blue-500';

export default function SecureFilesPage() {
  const {t} = useI18n();
  const user = getCurrentUser();
  const [files, setFiles] = useState<SecureFile[]>([]);
  const [activity, setActivity] = useState<any[]>([]);
  const [summary, setSummary] = useState<Summary>(emptySummary);
  const [folders, setFolders] = useState<string[]>([
    'Ownership Proof',
    'Evidence',
    'Legal',
    'Device',
    'Secrets',
  ]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('ALL');
  const [fileType, setFileType] = useState('ALL');
  const [status, setStatus] = useState('ALL');
  const [view, setView] = useState<'list' | 'grid'>('list');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [viewerFile, setViewerFile] = useState<SecureFile | null>(null);
  const [modal, setModal] = useState<
    'upload' | 'folder' | 'share' | 'request' | 'activity' | 'actions' | null
  >(null);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [uploadFolder, setUploadFolder] = useState('Ownership Proof');
  const [folderName, setFolderName] = useState('');
  const [recipientEmail, setRecipientEmail] = useState('');
  const [requestMessage, setRequestMessage] = useState(
    t('web.files.pleaseUploadTheRequestedDocuments'),
  );
  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selected = files.find(file => file.id === selectedId) || null;

  const load = useCallback(async () => {
    try {
      const [fileData, activityData, summaryData, folderData] =
        await Promise.all([
          getFiles(),
          getFileActivity(),
          getFileSummary(),
          getFileFolders(),
        ]);
      setFiles(fileData);
      setActivity(activityData);
      setSummary(summaryData);
      setFolders(folderData);
      setSelectedId(current =>
        current && fileData.some((file: SecureFile) => file.id === current)
          ? current
          : fileData[0]?.id || null,
      );
    } catch (error: any) {
      toast.error(error?.message || t('web.files.unableToLoadSecureFiles'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(
    () =>
      subscribeFileLive(data => setSummary(current => ({...current, ...data}))),
    [],
  );
  useEffect(
    () =>
      subscribeModuleSync(event => {
        if (
          !['files', 'sharing', 'recovery', 'access-policy'].includes(
            event.topic,
          ) ||
          syncTimer.current
        )
          return;
        syncTimer.current = setTimeout(() => {
          syncTimer.current = null;
          void load();
        }, 300);
      }),
    [load],
  );
  useEffect(() => {
    const timer = window.setInterval(() => void load(), 30000);
    return () => window.clearInterval(timer);
  }, [load]);
  useEffect(() => {
    setPage(1);
  }, [query, category, fileType, status, limit]);

  const filtered = useMemo(
    () =>
      files.filter(file => {
        const needle = query.trim().toLowerCase();
        const type = fileKind(file);
        return (
          (!needle ||
            [file.name, file.folder, file.mimeType, file.ownerName]
              .join(' ')
              .toLowerCase()
              .includes(needle)) &&
          (category === 'ALL' || file.folder === category) &&
          (fileType === 'ALL' || type === fileType) &&
          (status === 'ALL' ||
            (status === 'ENCRYPTED' && file.encrypted) ||
            (status === 'SCANNED' && file.scanned) ||
            (status === 'SHARED' && file.shared))
        );
      }),
    [files, query, category, fileType, status],
  );
  const pages = Math.max(1, Math.ceil(filtered.length / limit));
  const visible = filtered.slice((page - 1) * limit, page * limit);
  const usagePercent = Math.min(
    100,
    Math.round(
      (summary.storageUsedBytes / Math.max(summary.storageLimitBytes, 1)) * 100,
    ),
  );

  async function upload() {
    if (!pendingFiles.length) return toast.error(t('web.files.selectAtLeastOneFile'));
    setBusy('upload');
    try {
      for (const file of pendingFiles) {
        if (file.size > 12 * 1024 * 1024)
          throw new Error(`${file.name} exceeds the 12 MB upload limit`);
        await uploadSecureFile({
          name: file.name,
          folder: uploadFolder,
          mimeType: file.type || guessMime(file.name),
          sizeBytes: file.size,
          sensitivity: uploadFolder === 'Secrets' ? 'RESTRICTED' : 'PRIVATE',
          ownerName: user.fullName,
          device: 'Web Dashboard',
          contentBase64: await readBase64(file),
        });
      }
      toast.success(
        `${pendingFiles.length} file${
          pendingFiles.length === 1 ? '' : 's'
        } encrypted and uploaded`,
      );
      setPendingFiles([]);
      setModal(null);
      await load();
    } catch (error: any) {
      toast.error(error?.message || 'Upload failed');
    } finally {
      setBusy('');
    }
  }

  async function createFolder() {
    if (folderName.trim().length < 2) return toast.error(t('web.files.enterAFolderName'));
    setBusy('folder');
    try {
      const created = await createFileFolder(folderName.trim());
      setFolders(current => [...new Set([...current, created.name])]);
      setUploadFolder(created.name);
      setFolderName('');
      setModal(null);
      toast.success(t('web.files.secureFolderCreated'));
    } catch (error: any) {
      toast.error(error?.message || t('web.files.couldNotCreateFolder'));
    } finally {
      setBusy('');
    }
  }

  async function generateLink(openShare = false) {
    if (!selected) return toast.error(t('web.files.selectAFileFirst'));
    setBusy('share');
    try {
      const result = await shareFile(selected.id, {
        recipientEmail,
        expiresInHours: 48,
        watermark: true,
      });
      await navigator.clipboard.writeText(result.shareUrl);
      toast.success(t('web.files.secureLinkCopiedToClipboard'));
      if (openShare && recipientEmail)
        window.open(
          `mailto:${encodeURIComponent(
            recipientEmail,
          )}?subject=${encodeURIComponent(
            'Secure file from iSaveCloud',
          )}&body=${encodeURIComponent(
            `Open the secure file: ${result.shareUrl}\nOne-time passcode: ${result.oneTimePasscode}`,
          )}`,
        );
      setModal(null);
      setRecipientEmail('');
      await load();
    } catch (error: any) {
      toast.error(error?.message || t('web.files.couldNotCreateSecureLink'));
    } finally {
      setBusy('');
    }
  }

  async function requestFiles() {
    setBusy('request');
    try {
      const result = await requestSecureFiles({
        recipientEmail,
        message: requestMessage,
      });
      window.open(
        `mailto:${encodeURIComponent(
          recipientEmail,
        )}?subject=${encodeURIComponent(
          `Secure upload request ${result.id}`,
        )}&body=${encodeURIComponent(requestMessage)}`,
      );
      toast.success(t('web.files.fileRequestRecorded'));
      setModal(null);
      setRecipientEmail('');
      await load();
    } catch (error: any) {
      toast.error(error?.message || t('web.files.couldNotRequestFiles'));
    } finally {
      setBusy('');
    }
  }

  async function scan() {
    setBusy('scan');
    try {
      const result = await scanSecureFiles();
      toast.success(`${result.scannedFiles} files scanned — no threats found`);
      await load();
    } catch (error: any) {
      toast.error(error?.message || 'Scan failed');
    } finally {
      setBusy('');
    }
  }

  async function download(file: SecureFile) {
    setBusy(`download-${file.id}`);
    try {
      const {blob} = await fetchFileContent(file.id);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = file.name;
      anchor.click();
      URL.revokeObjectURL(url);
      toast.success(t('web.files.downloadStarted'));
    } catch (error: any) {
      toast.error(error?.message || 'Download failed');
    } finally {
      setBusy('');
    }
  }

  async function remove() {
    if (!selected || !window.confirm(`Delete ${selected.name}?`)) return;
    setBusy('delete');
    try {
      await deleteFile(selected.id);
      setModal(null);
      toast.success(t('web.files.fileMovedOutOfThe'));
      await load();
    } catch (error: any) {
      toast.error(error?.message || 'Delete failed');
    } finally {
      setBusy('');
    }
  }

  async function restore() {
    if (!selected) return;
    setBusy('restore');
    try {
      await restoreVersion(selected.id);
      toast.success(t('web.files.versionRestoreRequested'));
      setModal(null);
      await load();
    } catch (error: any) {
      toast.error(error?.message || 'Restore failed');
    } finally {
      setBusy('');
    }
  }

  return (
    <AppShell
      backgroundClassName="bg-[#020b17] text-white"
      contentClassName="flex w-full flex-col gap-4 p-4 md:p-6 xl:h-screen xl:gap-2.5 xl:overflow-hidden xl:px-6 xl:py-3">
      <header className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between xl:shrink-0 xl:gap-3">
        <div className="flex items-center gap-4 xl:gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-xl bg-blue-600/15 text-blue-400 shadow-[0_0_22px_rgba(37,99,235,.2)] xl:h-9 xl:w-9">
            <FileLock2 size={28} />
          </div>
          <div>
            <h1 className="text-2xl font-black xl:text-xl">{t('nav.files')}</h1>
            <p className="mt-1 max-w-xl text-xs text-slate-300 xl:mt-0 xl:hidden 2xl:block">
              {t('web.files.storeEncryptedFilesOwnershipDocuments')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="hidden min-w-64 rounded-xl border border-[#17304f] bg-[#071321] px-4 py-2.5 sm:block xl:min-w-52 xl:px-3 xl:py-1.5">
            <div className="flex items-center gap-3">
              <ShieldCheck className="text-emerald-400" />
              <div className="flex-1">
                <p className="text-xs font-bold">{t('web.files.vaultSecurityScore')}</p>
                <p className="text-xs text-emerald-400">
                  <b>{summary.securityScore} / 100</b> &nbsp;{' '}
                  {summary.securityScore >= 90 ? t('web.dashboard.excellent') : t('web.advanced.protected')}
                </p>
                <div className="mt-2 h-1 overflow-hidden rounded bg-slate-800 xl:mt-1">
                  <div
                    className="h-full bg-emerald-400"
                    style={{width: `${summary.securityScore}%`}}
                  />
                </div>
              </div>
            </div>
          </div>
          <button
            onClick={() => setModal('activity')}
            className="flex h-10 items-center gap-2 rounded-lg border border-[#294260] bg-[#0a192c] px-4 text-sm font-semibold hover:bg-[#10243d] xl:h-8 xl:px-3 xl:text-xs">
            <Activity size={16} /> {t('web.files.activityLog')}
          </button>
          <button
            onClick={() => setModal('upload')}
            className="flex h-10 items-center gap-2 rounded-lg bg-blue-600 px-5 text-sm font-bold hover:bg-blue-500 xl:h-8 xl:px-3 xl:text-xs">
            <Plus size={18} /> {t('web.files.uploadFiles')} <ChevronDown size={15} />
          </button>
        </div>
      </header>

      <div className="grid items-start gap-4 min-[1400px]:grid-cols-[minmax(0,1fr)_375px] xl:min-h-0 xl:flex-1 xl:grid-cols-[minmax(0,1fr)_320px] xl:items-stretch xl:gap-2.5 2xl:grid-cols-[minmax(0,1fr)_375px]">
        <div className="flex min-h-0 min-w-0 flex-col gap-4 xl:gap-2.5">
          <section className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:shrink-0 xl:grid-cols-5 xl:gap-2.5">
            <Stat
              icon={<FolderKey />}
              label={t('web.files.totalFiles')}
              value={summary.total}
              note={`↑ ${summary.monthlyUploads} this month`}
              noteTone="text-emerald-400"
              tone="text-sky-400 bg-sky-500/10 border-sky-500/25"
            />
            <Stat
              icon={<LockKeyhole />}
              label={t('web.files.encryptedFiles')}
              value={summary.encrypted}
              note={
                summary.total
                  ? `${Math.round(
                      (summary.encrypted / summary.total) * 100,
                    )}% encrypted`
                  : t('web.files.100Encrypted')
              }
              noteTone="text-emerald-400"
              tone="text-emerald-400 bg-emerald-500/10 border-emerald-500/25"
            />
            <Stat
              icon={<HardDrive />}
              label={t('web.backup.storageUsed')}
              value={formatBytes(summary.storageUsedBytes)}
              note={`of ${formatBytes(
                summary.storageLimitBytes,
              )} (${usagePercent}%)`}
              progress={usagePercent}
              tone="text-violet-400 bg-violet-500/10 border-violet-500/25"
            />
            <Stat
              icon={<Upload />}
              label={t('web.files.recentUploads')}
              value={summary.recentUploads}
              note={t('web.files.last7Days')}
              tone="text-fuchsia-400 bg-fuchsia-500/10 border-fuchsia-500/25"
            />
            <Stat
              icon={<Shield />}
              label={t('web.advanced.failed')}
              value={summary.failedScans}
              note={summary.failedScans ? t('m.registerDeviceScreen.reviewRequired') : t('web.files.allClear')}
              tone="text-rose-400 bg-rose-500/10 border-rose-500/25"
            />
          </section>

          <section className={`${panel} flex flex-col gap-2 p-3 lg:flex-row xl:shrink-0 xl:p-2`}>
            <label className="flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-[#294260] bg-[#050e1a] px-3 xl:min-w-40">
              <Search size={17} className="text-slate-500" />
              <input
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder={t('web.files.searchFilesByNameType')}
                className="h-10 min-w-0 flex-1 bg-transparent text-sm outline-none xl:h-9"
              />
            </label>
            <FilterSelect
              value={category}
              setValue={setCategory}
              label={t('web.files.allCategories')}
              options={folders}
            />
            <FilterSelect
              value={fileType}
              setValue={setFileType}
              label={t('web.files.allTypes')}
              options={['PDF', 'IMAGE', 'ARCHIVE', 'DOCUMENT', 'OTHER']}
            />
            <FilterSelect
              value={status}
              setValue={setStatus}
              label={t('web.files.allStatus')}
              options={['ENCRYPTED', 'SCANNED', 'SHARED']}
            />
            <button
              onClick={() => {
                setQuery('');
                setCategory('ALL');
                setFileType('ALL');
                setStatus('ALL');
              }}
              className="flex h-10 items-center justify-center gap-2 rounded-lg border border-[#294260] bg-[#081625] px-4 text-sm xl:h-9 xl:px-2.5">
              <Filter size={15} /> <span className="xl:hidden 2xl:inline">{t('web.activity.filters')}</span>
            </button>
          </section>

          <section className={`${panel} flex flex-col overflow-hidden xl:min-h-0 xl:flex-1`}>
            <div className="flex items-center justify-between px-5 py-4 xl:shrink-0 xl:py-2">
              <h2 className="font-bold">{t('web.files.files')}{filtered.length})</h2>
              <div className="flex gap-2">
                <button
                  onClick={() => setView('list')}
                  className={`rounded-lg p-2 ${
                    view === 'list' ? 'bg-blue-600' : 'border border-[#294260]'
                  }`}>
                  <List size={16} />
                </button>
                <button
                  onClick={() => setView('grid')}
                  className={`rounded-lg p-2 ${
                    view === 'grid' ? 'bg-blue-600' : 'border border-[#294260]'
                  }`}>
                  <Grid2X2 size={16} />
                </button>
              </div>
            </div>
            {view === 'list' ? (
              <div className="overflow-x-auto xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
                <table className="w-full min-w-220 text-left text-xs xl:min-w-0">
                  <thead className="sticky top-0 z-10 border-y border-[#17304f] bg-[#071422] text-slate-400">
                    <tr>
                      <th className="px-5 py-3 xl:px-3 xl:py-1.5">{t('web.files.name')}</th>
                      <th className="px-3 py-3 xl:px-2 xl:py-1.5">{t('web.activity.category')}</th>
                      <th className="px-3 py-3 xl:px-2 xl:py-1.5">{t('web.advanced.type')}</th>
                      <th className="px-3 py-3 xl:px-2 xl:py-1.5">{t('web.backendControls.size')}</th>
                      <th className="px-3 py-3 xl:px-2 xl:py-1.5">{t('web.files.modified')}</th>
                      <th className="px-3 py-3 xl:hidden xl:px-2 xl:py-1.5 2xl:table-cell">{t('web.files.security')}</th>
                      <th className="px-5 py-3 text-right xl:px-3 xl:py-1.5">{t('web.advanced.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#142840]">
                    {visible.map(file => (
                      <FileRow
                        key={file.id}
                        file={file}
                        active={selectedId === file.id}
                        select={() => setSelectedId(file.id)}
                        preview={() => setViewerFile(file)}
                        share={() => {
                          setSelectedId(file.id);
                          setModal('share');
                        }}
                        download={() => void download(file)}
                        more={() => {
                          setSelectedId(file.id);
                          setModal('actions');
                        }}
                        busy={busy}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:min-h-0 xl:flex-1 xl:content-start xl:gap-2 xl:overflow-y-auto xl:p-3">
                {visible.map(file => (
                  <button
                    key={file.id}
                    onClick={() => {
                      setSelectedId(file.id);
                      setViewerFile(file);
                    }}
                    className={`rounded-xl border p-4 text-left transition hover:bg-blue-500/5 ${
                      selectedId === file.id
                        ? 'border-blue-500 bg-blue-500/5'
                        : 'border-[#213a58]'
                    }`}>
                    <div className="flex items-start justify-between">
                      <FileGlyph file={file} large />
                      <span className="text-[10px] text-emerald-400">
                        <LockKeyhole className="inline" size={12} /> {t('web.files.encrypted')}
                      </span>
                    </div>
                    <p className="mt-4 truncate font-semibold">{file.name}</p>
                    <p className="mt-1 text-xs text-slate-400">
                      {file.folder} · {formatBytes(file.sizeBytes)}
                    </p>
                  </button>
                ))}
              </div>
            )}
            {!loading && visible.length === 0 && (
              <div className="py-16 text-center xl:py-8">
                <FileLock2 className="mx-auto text-slate-600" size={38} />
                <p className="mt-3 font-semibold">{t('web.files.noSecureFilesFound')}</p>
                <p className="mt-1 text-xs text-slate-500">
                  {t('web.files.uploadAFileOrAdjust')}
                </p>
              </div>
            )}
            <div className="flex flex-col items-center justify-between gap-3 border-t border-[#17304f] px-5 py-4 text-xs text-slate-300 sm:flex-row xl:shrink-0 xl:py-2">
              <p>
                {t('web.activity.showing')} {filtered.length ? (page - 1) * limit + 1 : 0} to{' '}
                {Math.min(page * limit, filtered.length)} of {filtered.length}{' '}
                files
              </p>
              <div className="flex items-center gap-2">
                <button
                  disabled={page <= 1}
                  onClick={() => setPage(value => Math.max(1, value - 1))}
                  className="rounded border border-[#294260] p-2 disabled:opacity-30">
                  <ChevronLeft size={14} />
                </button>
                {paginationItems(page, pages).map((item, index) =>
                  item === 'ellipsis' ? (
                    <span
                      key={`ellipsis-${index}`}
                      className="grid h-8 min-w-8 place-items-center text-slate-500">
                      …
                    </span>
                  ) : (
                    <button
                      key={item}
                      onClick={() => setPage(item)}
                      className={`grid h-8 min-w-8 place-items-center rounded border px-2 font-semibold ${
                        page === item
                          ? 'border-blue-500 bg-blue-600 text-white'
                          : 'border-[#294260] bg-[#071321] text-slate-300 hover:bg-[#10243d]'
                      }`}>
                      {item}
                    </button>
                  ),
                )}
                <button
                  disabled={page >= pages}
                  onClick={() => setPage(value => Math.min(pages, value + 1))}
                  className="rounded border border-[#294260] p-2 disabled:opacity-30">
                  <ChevronRight size={14} />
                </button>
                <select
                  value={limit}
                  onChange={event => setLimit(Number(event.target.value))}
                  className="ml-2 h-8 rounded border border-[#294260] bg-[#071321] px-2">
                  <option value={7}>{t('web.files.7Page')}</option>
                  <option value={10}>{t('web.files.10Page')}</option>
                  <option value={20}>{t('web.files.20Page')}</option>
                </select>
              </div>
            </div>
          </section>
        </div>

        <aside className="flex min-h-0 flex-col gap-3 xl:gap-2.5">
          <StoragePanel summary={summary} usagePercent={usagePercent} />
          <section className={`${panel} p-4 xl:shrink-0 xl:p-3`}>
            <h2 className="font-bold">{t('web.dashboard.quickActions')}</h2>
            <div className="mt-3 grid grid-cols-3 gap-2 xl:mt-1.5 xl:gap-1.5">
              <Quick
                icon={<CloudUpload />}
                label={t('web.files.uploadFiles')}
                onClick={() => setModal('upload')}
              />
              <Quick
                icon={<FolderKey />}
                label={t('web.files.createFolder')}
                onClick={() => setModal('folder')}
                amber
              />
              <Quick
                icon={<Share2 />}
                label={t('web.files.shareSecurely')}
                disabled={!selected}
                onClick={() => setModal('share')}
              />
              <Quick
                icon={<Link2 />}
                label={t('web.files.generateLink')}
                disabled={!selected || Boolean(busy)}
                onClick={() => void generateLink()}
              />
              <Quick
                icon={<Send />}
                label={t('web.files.requestFiles')}
                onClick={() => setModal('request')}
              />
              <Quick
                icon={
                  busy === 'scan' ? (
                    <Loader2 className="animate-spin" />
                  ) : (
                    <ShieldCheck />
                  )
                }
                label={t('web.files.scanFiles')}
                disabled={Boolean(busy)}
                onClick={() => void scan()}
              />
            </div>
          </section>
          <Compliance />
        </aside>
      </div>

      <EnterpriseFileViewer
        open={Boolean(viewerFile)}
        file={viewerFile}
        onOpenChange={open => !open && setViewerFile(null)}
        onShare={file => {
          setSelectedId(file.id);
          setModal('share');
        }}
        onRestore={file => {
          setSelectedId(file.id);
          void restoreVersion(file.id).then(load);
        }}
      />
      <Modal
        open={modal === 'upload'}
        close={() => setModal(null)}
        title={t('web.files.uploadEncryptedFiles')}>
        <input
          type="file"
          multiple
          onChange={event =>
            setPendingFiles(Array.from(event.target.files || []))
          }
          className={inputClass}
        />
        <Field label={t('web.files.secureFolder')}>
          <select
            value={uploadFolder}
            onChange={event => setUploadFolder(event.target.value)}
            className={inputClass}>
            {folders.map(name => (
              <option key={name}>{name}</option>
            ))}
          </select>
        </Field>
        {pendingFiles.length > 0 && (
          <div className="max-h-32 space-y-1 overflow-y-auto rounded-lg bg-[#06101d] p-3 text-xs">
            {pendingFiles.map(file => (
              <p
                key={`${file.name}-${file.size}`}
                className="flex justify-between">
                <span className="truncate">{file.name}</span>
                <span className="text-slate-500">{formatBytes(file.size)}</span>
              </p>
            ))}
          </div>
        )}
        <ModalActions
          busy={busy === 'upload'}
          close={() => setModal(null)}
          submit={() => void upload()}
          label={t('web.files.encryptUpload')}
        />
      </Modal>
      <Modal
        open={modal === 'folder'}
        close={() => setModal(null)}
        title={t('web.files.createSecureFolder')}>
        <Field label={t('web.files.folderName')}>
          <input
            value={folderName}
            onChange={event => setFolderName(event.target.value)}
            className={inputClass}
            placeholder={t('web.files.eGInsuranceRecords')}
          />
        </Field>
        <ModalActions
          busy={busy === 'folder'}
          close={() => setModal(null)}
          submit={() => void createFolder()}
          label={t('web.files.createFolder')}
        />
      </Modal>
      <Modal
        open={modal === 'share'}
        close={() => setModal(null)}
        title={t('web.files.shareSecurely')}>
        <p className="text-xs text-slate-400">
          {t('web.files.createsAWatermarkedViewOnly')}
        </p>
        <Field label={t('web.files.recipientEmail')}>
          <input
            type="email"
            value={recipientEmail}
            onChange={event => setRecipientEmail(event.target.value)}
            className={inputClass}
            placeholder="recipient@example.com"
          />
        </Field>
        <ModalActions
          busy={busy === 'share'}
          close={() => setModal(null)}
          submit={() => void generateLink(true)}
          label={t('web.files.createShare')}
        />
      </Modal>
      <Modal
        open={modal === 'request'}
        close={() => setModal(null)}
        title={t('web.files.requestSecureFiles')}>
        <Field label={t('web.files.recipientEmail')}>
          <input
            type="email"
            value={recipientEmail}
            onChange={event => setRecipientEmail(event.target.value)}
            className={inputClass}
            placeholder="recipient@example.com"
          />
        </Field>
        <Field label={t('web.files.message')}>
          <textarea
            value={requestMessage}
            onChange={event => setRequestMessage(event.target.value)}
            className={`${inputClass} h-28 py-3`}
          />
        </Field>
        <ModalActions
          busy={busy === 'request'}
          close={() => setModal(null)}
          submit={() => void requestFiles()}
          label={t('web.files.sendRequest')}
        />
      </Modal>
      <Modal
        open={modal === 'activity'}
        close={() => setModal(null)}
        title={t('web.files.secureFileActivity')}>
        <div className="max-h-[60vh] space-y-2 overflow-y-auto">
          {activity.map(item => (
            <div
              key={item.id}
              className="rounded-lg border border-[#213a58] bg-[#071321] p-3">
              <div className="flex justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold">
                    {humanize(item.action)}
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    {item.actorName} ·{' '}
                    {item.file?.name || item.metadata?.name || t('web.files.vaultEvent')}
                  </p>
                </div>
                <span
                  className={
                    item.result === 'SUCCESS'
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                  }>
                  {item.result}
                </span>
              </div>
              <p className="mt-2 text-[10px] text-slate-500">
                {new Date(item.createdAt).toLocaleString()} ·{' '}
                {item.device || t('web.files.system')}
              </p>
            </div>
          ))}
          {!activity.length && (
            <p className="py-8 text-center text-slate-500">
              {t('web.files.noActivityRecorded')}
            </p>
          )}
        </div>
      </Modal>
      <Modal
        open={modal === 'actions'}
        close={() => setModal(null)}
        title={selected?.name || t('web.files.fileActions')}>
        <div className="grid gap-2">
          <button
            onClick={() => selected && setViewerFile(selected)}
            className="rounded-lg border border-[#294260] p-3 text-left hover:bg-white/5">
            <FileText className="mr-2 inline" size={17} /> {t('web.files.previewFile')}
          </button>
          <button
            disabled={busy === 'restore'}
            onClick={() => void restore()}
            className="rounded-lg border border-[#294260] p-3 text-left hover:bg-white/5">
            <Archive className="mr-2 inline" size={17} /> {t('web.files.restorePreviousVersion')}
          </button>
          <button
            disabled={busy === 'delete'}
            onClick={() => void remove()}
            className="rounded-lg border border-rose-500/30 p-3 text-left text-rose-400 hover:bg-rose-500/10">
            <Trash2 className="mr-2 inline" size={17} /> {t('web.files.deleteFromVault')}
          </button>
        </div>
      </Modal>
    </AppShell>
  );
}

function Stat({
  icon,
  label,
  value,
  note,
  tone,
  progress,
  noteTone,
}: {
  icon: ReactNode;
  label: string;
  value: string | number;
  note: string;
  tone: string;
  progress?: number;
  noteTone?: string;
}) {
  return (
    <article className={`${panel} p-4 xl:px-3 xl:py-2`}>
      <div className="flex items-center gap-3 xl:gap-2.5">
        <div
          className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl border xl:h-8 xl:w-8 ${tone}`}>
          {icon}
        </div>
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-200">{label}</p>
          <p className="mt-1 truncate text-xl font-black xl:mt-0 xl:leading-tight">{value}</p>
        </div>
      </div>
      {progress !== undefined && (
        <div className="mt-3 h-1.5 overflow-hidden rounded bg-[#14253d] xl:mt-1.5 xl:h-1">
          <div
            className="h-full rounded bg-violet-500"
            style={{width: `${progress}%`}}
          />
        </div>
      )}
      <p className={`mt-2 truncate text-[10px] xl:mt-1 ${noteTone || 'text-slate-400'}`}>
        {note}
      </p>
    </article>
  );
}
function FilterSelect({
  value,
  setValue,
  label,
  options,
}: {
  value: string;
  setValue: (value: string) => void;
  label: string;
  options: string[];
}) {
  return (
    <select
      value={value}
      onChange={event => setValue(event.target.value)}
      className="h-10 rounded-lg border border-[#294260] bg-[#081625] px-3 text-sm xl:h-9 xl:max-w-28 xl:px-2 xl:text-xs 2xl:max-w-none 2xl:px-3 2xl:text-sm">
      <option value="ALL">{label}</option>
      {options.map(option => (
        <option key={option} value={option}>
          {option}
        </option>
      ))}
    </select>
  );
}
function FileRow({
  file,
  active,
  select,
  preview,
  share,
  download,
  more,
  busy,
}: {
  file: SecureFile;
  active: boolean;
  select: () => void;
  preview: () => void;
  share: () => void;
  download: () => void;
  more: () => void;
  busy: string;
}) {
  const {t} = useI18n();
  return (
    <tr
      onClick={select}
      className={`cursor-pointer hover:bg-blue-500/5 ${
        active ? 'bg-blue-500/[.06]' : ''
      }`}>
      <td className="px-5 py-3 xl:px-3 xl:py-1.5">
        <button
          onClick={event => {
            event.stopPropagation();
            preview();
          }}
          className="flex items-center gap-3 text-left">
          <FileGlyph file={file} />
          <div className="min-w-0">
            <p className="max-w-56 truncate font-semibold text-white xl:max-w-44 2xl:max-w-56">
              {file.name}
            </p>
            <p className="mt-1 max-w-56 truncate text-[10px] text-slate-500 xl:mt-0 xl:max-w-44 2xl:max-w-56">
              {fileDescription(file)}
            </p>
          </div>
        </button>
      </td>
      <td className="px-3 py-3 xl:px-2 xl:py-1.5">
        <span
          className={`rounded border px-2 py-1 text-[10px] ${categoryTone(
            file.folder,
          )}`}>
          {displayCategory(file.folder)}
        </span>
      </td>
      <td className="px-3 py-3 text-slate-300 xl:px-2 xl:py-1.5">{displayFileType(file)}</td>
      <td className="whitespace-nowrap px-3 py-3 text-slate-300 xl:px-2 xl:py-1.5">
        {formatBytes(file.sizeBytes)}
      </td>
      <td className="whitespace-nowrap px-3 py-3 xl:px-2 xl:py-1.5">
        <p>
          {new Date(file.updatedAt).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          })}
        </p>
        <p className="mt-1 text-[10px] text-slate-500 xl:mt-0">
          {new Date(file.updatedAt).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          })}
        </p>
      </td>
      <td className="px-3 py-3 xl:hidden xl:px-2 xl:py-1.5 2xl:table-cell">
        <span className="inline-flex items-center gap-1 text-emerald-400">
          <LockKeyhole size={13} /> {t('web.files.encrypted')}
        </span>
      </td>
      <td className="px-5 py-3 xl:px-3 xl:py-1.5">
        <div className="flex justify-end gap-1">
          <button
            title={t('web.files.shareSecurely2')}
            onClick={event => {
              event.stopPropagation();
              share();
            }}
            className="rounded p-2 hover:bg-white/10 xl:p-1.5">
            <Share2 size={15} />
          </button>
          <button
            title={t('web.files.download')}
            disabled={busy === `download-${file.id}`}
            onClick={event => {
              event.stopPropagation();
              download();
            }}
            className="rounded p-2 hover:bg-white/10 xl:p-1.5">
            {busy === `download-${file.id}` ? (
              <Loader2 size={15} className="animate-spin" />
            ) : (
              <Download size={15} />
            )}
          </button>
          <button
            title={t('web.files.moreActions')}
            onClick={event => {
              event.stopPropagation();
              more();
            }}
            className="rounded p-2 hover:bg-white/10 xl:p-1.5">
            <MoreVertical size={15} />
          </button>
        </div>
      </td>
    </tr>
  );
}
function FileGlyph({file, large}: {file: SecureFile; large?: boolean}) {
  const kind = fileKind(file);
  const spreadsheet =
    /spreadsheet|excel|csv/i.test(file.mimeType) ||
    /\.(xlsx?|csv)$/i.test(file.name);
  const Icon =
    kind === 'IMAGE'
      ? FileImage
      : kind === 'ARCHIVE'
      ? FileArchive
      : kind === 'PDF'
      ? FileText
      : spreadsheet
      ? FileSpreadsheet
      : File;
  const tone =
    kind === 'PDF'
      ? 'border-rose-500/25 bg-rose-500/10 text-rose-400'
      : kind === 'IMAGE' || spreadsheet
      ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-400'
      : kind === 'ARCHIVE'
      ? 'border-amber-500/25 bg-amber-500/10 text-amber-400'
      : kind === 'OTHER'
      ? 'border-violet-500/25 bg-violet-500/10 text-violet-400'
      : 'border-blue-500/25 bg-blue-500/10 text-blue-300';
  return (
    <div
      className={`grid shrink-0 place-items-center rounded-lg border ${tone} ${
        large ? 'h-12 w-12' : 'h-9 w-9 xl:h-7 xl:w-7'
      }`}>
      <Icon size={large ? 23 : 17} />
    </div>
  );
}
function StoragePanel({
  summary,
  usagePercent,
}: {
  summary: Summary;
  usagePercent: number;
}) {
  const {t} = useI18n();
  const categories = ['Documents', 'Images', 'Archives', 'Others'];
  const colors = ['#2176ff', '#13bd82', '#7c3aed', '#506080'];
  const total = Math.max(summary.storageUsedBytes, 1);
  let cursor = 0;
  const stops = categories.map((name, index) => {
    const start = cursor;
    cursor += ((summary.categoryBytes[name] || 0) / total) * 100;
    return `${colors[index]} ${start}% ${cursor}%`;
  });
  return (
    <section className={`${panel} p-4 xl:shrink-0 xl:p-3`}>
      <div className="flex justify-between">
        <h2 className="font-bold">{t('web.backup.storageOverview')}</h2>
        <Link href="/billing" className="text-xs text-blue-400">
          {t('web.files.viewDetails')}
        </Link>
      </div>
      <div className="mt-5 flex items-center gap-5 xl:mt-2 xl:gap-4">
        <div
          className="grid h-36 w-36 shrink-0 place-items-center rounded-full xl:h-24 xl:w-24"
          style={{
            background: summary.storageUsedBytes
              ? `conic-gradient(${stops.join(',')})`
              : '#172a45',
          }}>
          <div className="grid h-24 w-24 place-items-center rounded-full bg-[#091727] text-center xl:h-16 xl:w-16">
            <div>
              <p className="text-xl font-black xl:text-sm">
                {formatBytes(summary.storageUsedBytes)}
              </p>
              <p className="text-[10px] text-slate-400">{t('web.backup.used')}</p>
            </div>
          </div>
        </div>
        <div className="min-w-0 flex-1 space-y-3 xl:space-y-1">
          {categories.map((name, index) => (
            <div
              key={name}
              className="flex items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-2">
                <i
                  className="h-2.5 w-2.5 rounded-full"
                  style={{background: colors[index]}}
                />
                {name}
              </span>
              <b className="whitespace-nowrap text-[10px]">
                {formatBytes(summary.categoryBytes[name] || 0)} (
                {Math.round(((summary.categoryBytes[name] || 0) / total) * 100)}
                %)
              </b>
            </div>
          ))}
        </div>
      </div>
      <div className="mt-5 flex justify-between text-xs xl:mt-2">
        <span>{t('web.files.totalStorage')} {formatBytes(summary.storageLimitBytes)}</span>
        <b className="text-blue-400">{usagePercent}{t('web.files.used')}</b>
      </div>
    </section>
  );
}
function Quick({
  icon,
  label,
  onClick,
  disabled,
  amber,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  amber?: boolean;
}) {
  return (
    <button
      disabled={disabled}
      onClick={onClick}
      className="flex min-h-18 flex-col items-center justify-center gap-2 rounded-lg border border-[#213a58] bg-[#091727] p-2 text-[10px] font-semibold hover:bg-[#10243d] disabled:opacity-35 xl:min-h-12 xl:gap-1 xl:p-1">
      <span className={amber ? 'text-amber-400' : 'text-blue-300'}>{icon}</span>
      {label}
    </button>
  );
}
function Compliance() {
  const {t} = useI18n();
  return (
    <section className={`${panel} flex flex-col overflow-hidden xl:min-h-0 xl:flex-1`}>
      <h2 className="p-4 font-bold xl:shrink-0 xl:px-3 xl:py-2">{t('web.files.securityCompliance')}</h2>
      <div className="divide-y divide-[#17304f] xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
        {[
          ['End-to-End Encryption', 'AES-256-GCM'],
          [t('web.files.virusMalwareScan'), 'Real-time protection'],
          ['Version History', '30 day retention'],
          ['Audit Logging', t('web.files.allAccessRecorded')],
        ].map(([name, note], index) => (
          <div key={name} className="flex items-center gap-3 px-4 py-3 xl:px-3 xl:py-1.5">
            <div className="text-emerald-400">
              {index === 3 ? <FileText size={17} /> : <ShieldCheck size={17} />}
            </div>
            <div className="flex-1">
              <p className="text-xs font-semibold">{name}</p>
              <p className="text-[10px] text-slate-400">{note}</p>
            </div>
            <span className="flex items-center gap-1 text-[10px] font-semibold text-emerald-400">
              <Check size={12} /> {t('web.backup.active')}
            </span>
          </div>
        ))}
      </div>
      <p className="flex items-center gap-2 border-t border-[#17304f] px-4 py-3 text-[10px] text-slate-400 xl:shrink-0 xl:px-3 xl:py-1.5">
        <Shield size={13} className="text-emerald-400" /> {t('web.files.allFilesAreEncryptedBefore')}
      </p>
    </section>
  );
}
function Modal({
  open,
  close,
  title,
  children,
}: {
  open: boolean;
  close: () => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={value => !value && close()}>
      <DialogContent className="max-w-xl rounded-xl border-[#294260] bg-[#071321] text-white">
        <DialogHeader>
          <DialogTitle className="flex items-center justify-between text-xl">
            {title}
            <button onClick={close}>
              <X size={18} />
            </button>
          </DialogTitle>
        </DialogHeader>
        <div className="mt-2 space-y-4">{children}</div>
      </DialogContent>
    </Dialog>
  );
}
function Field({label, children}: {label: string; children: ReactNode}) {
  return (
    <label className="block text-xs font-semibold text-slate-300">
      <span className="mb-2 block">{label}</span>
      {children}
    </label>
  );
}
function ModalActions({
  busy,
  close,
  submit,
  label,
}: {
  busy: boolean;
  close: () => void;
  submit: () => void;
  label: string;
}) {
  const {t} = useI18n();
  return (
    <div className="flex justify-end gap-3 pt-2">
      <Button
        variant="outline"
        onClick={close}
        className="border-[#294260] bg-transparent text-white">
        {t('web.advanced.cancel')}
      </Button>
      <Button
        disabled={busy}
        onClick={submit}
        className="bg-blue-600 hover:bg-blue-500">
        {busy && <Loader2 className="mr-2 animate-spin" size={15} />} {label}
      </Button>
    </div>
  );
}
function fileKind(file: SecureFile) {
  const mime = String(file.mimeType || '').toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase();
  if (mime.includes('pdf') || ext === 'pdf') return 'PDF';
  if (mime.startsWith('image/')) return 'IMAGE';
  if (
    /zip|rar|7z|tar|gzip/.test(mime) ||
    ['zip', 'rar', '7z'].includes(ext || '')
  )
    return 'ARCHIVE';
  if (
    /document|sheet|word|excel|text|csv/.test(mime) ||
    ['doc', 'docx', 'xls', 'xlsx', 'txt', 'csv'].includes(ext || '')
  )
    return 'DOCUMENT';
  return 'OTHER';
}

function displayFileType(file: SecureFile) {
  const extension = file.name.split('.').pop()?.toUpperCase();
  if (extension && ['PDF', 'JPG', 'JPEG', 'PNG', 'ZIP', 'XLSX', 'XLS', 'TXT'].includes(extension)) {
    return extension === 'JPEG' ? 'JPG' : extension;
  }
  return fileKind(file);
}

function displayCategory(value: string) {
  return String(value || '').replace(/\s+Proof$/i, '') || 'General';
}

function fileDescription(file: SecureFile) {
  const name = file.name.toLowerCase();
  if (name.includes('receipt')) return 'Receipt';
  if (name.includes('warranty')) return 'Warranty';
  if (name.includes('photo')) return 'Device Photo';
  if (name.includes('evidence')) return 'Evidence Bundle';
  if (name.includes('police')) return 'Police Report';
  if (name.includes('activation')) return 'Activation Record';
  if (name.includes('carrier') || name.includes('pin')) return 'Recovery Secret';
  return humanize(file.name.replace(/\.[^.]+$/, '').replaceAll('-', '_'));
}

function categoryTone(value: string) {
  const category = String(value || '').toLowerCase();
  if (category.includes('ownership'))
    return 'border-amber-500/35 bg-amber-500/5 text-amber-300';
  if (category.includes('evidence'))
    return 'border-violet-500/35 bg-violet-500/5 text-violet-300';
  if (category.includes('legal'))
    return 'border-blue-500/35 bg-blue-500/5 text-blue-300';
  if (category.includes('device'))
    return 'border-cyan-500/35 bg-cyan-500/5 text-cyan-300';
  if (category.includes('secret'))
    return 'border-fuchsia-500/35 bg-fuchsia-500/5 text-fuchsia-300';
  return 'border-slate-500/35 bg-slate-500/5 text-slate-300';
}
function formatBytes(value: number) {
  if (!value) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.min(
    units.length - 1,
    Math.floor(Math.log(value) / Math.log(1024)),
  );
  return `${(value / 1024 ** index).toFixed(index > 1 ? 2 : 1)} ${
    units[index]
  }`;
}
function guessMime(name: string) {
  const ext = name.split('.').pop()?.toLowerCase();
  return ext === 'pdf'
    ? 'application/pdf'
    : ['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext || '')
    ? `image/${ext === 'jpg' ? 'jpeg' : ext}`
    : ['zip', 'rar', '7z'].includes(ext || '')
    ? 'application/zip'
    : ext === 'txt'
    ? 'text/plain'
    : 'application/octet-stream';
}
async function readBase64(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}
function humanize(value: string) {
  return String(value || '')
    .replaceAll('_', ' ')
    .toLowerCase()
    .replace(/\b\w/g, char => char.toUpperCase());
}

function paginationItems(page: number, pages: number) {
  if (pages <= 5) return Array.from({length: pages}, (_, index) => index + 1);
  const items: Array<number | 'ellipsis'> = [1];
  if (page > 3) items.push('ellipsis');
  for (
    let value = Math.max(2, page - 1);
    value <= Math.min(pages - 1, page + 1);
    value += 1
  ) {
    items.push(value);
  }
  if (page < pages - 2) items.push('ellipsis');
  items.push(pages);
  return items;
}
