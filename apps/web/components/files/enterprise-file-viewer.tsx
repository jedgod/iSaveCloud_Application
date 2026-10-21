'use client';

import {useEffect, useMemo, useState} from 'react';
import {
  Download,
  ExternalLink,
  FileText,
  ImageIcon,
  Lock,
  RotateCcw,
  ShieldCheck,
  Share2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

import {
  fileContentUrl,
  filePreviewUrl,
  logFileView,
} from '@/lib/file-viewer-api';

import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
import {Separator} from '@/components/ui/separator';
import {useI18n} from '@/components/i18n-provider';

type SecureFile = {
  id: string;
  name: string;
  folder: string;
  mimeType: string;
  sizeBytes: number;
  ownerName: string;
  sensitivity: string;
  encrypted?: boolean;
  scanned?: boolean;
  versioned?: boolean;
  shared?: boolean;
  updatedAt: string;
};

type Props = {
  open: boolean;
  file: SecureFile | null;
  onOpenChange: (open: boolean) => void;
  onShare?: (file: SecureFile) => void;
  onRestore?: (file: SecureFile) => void;
};

export function EnterpriseFileViewer({
  open,
  file,
  onOpenChange,
  onShare,
  onRestore,
}: Props) {
  const {t} = useI18n();
  const zoomLevels = [
    'scale-50',
    'scale-[0.6]',
    'scale-[0.7]',
    'scale-[0.8]',
    'scale-[0.9]',
    'scale-100',
    'scale-110',
    'scale-[1.2]',
    'scale-[1.3]',
    'scale-[1.4]',
    'scale-150',
    'scale-[1.6]',
    'scale-[1.7]',
    'scale-[1.8]',
    'scale-[1.9]',
    'scale-200',
    'scale-[2.1]',
    'scale-[2.2]',
    'scale-[2.3]',
    'scale-[2.4]',
    'scale-[2.5]',
  ];
  const [zoomIndex, setZoomIndex] = useState(5);
  const [imageError, setImageError] = useState(false);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);

  const contentUrl = useMemo(() => {
    return file ? fileContentUrl(file.id) : '';
  }, [file]);

  const previewUrl = useMemo(() => {
    return file ? filePreviewUrl(file.id) : '';
  }, [file]);

  useEffect(() => {
    if (!open || !file) {
      return;
    }
    void logFileView(file.id);
  }, [open, file]);

  useEffect(() => {
    let cancelled = false;

    async function checkPreviewSource() {
      if (!open || !file) {
        setPreviewNotice(null);
        return;
      }

      const ext = String(file.name ?? '')
        .split('.')
        .pop()
        ?.toLowerCase();
      const office = ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'].includes(
        ext ?? '',
      );
      const targetUrl = office ? previewUrl : contentUrl;

      try {
        const response = await fetch(targetUrl, {
          method: 'HEAD',
          cache: 'no-store',
        });

        if (cancelled) {
          return;
        }

        if (!response.ok) {
          if (response.status === 404) {
            setPreviewNotice(
              t('web.enterpriseFileViewer.storedFileBytesAreMissing'),
            );
            return;
          }

          setPreviewNotice(`Preview request failed (${response.status}).`);
          return;
        }

        const isPlaceholder =
          response.headers.get('x-preview-placeholder') === '1';
        const contentType = response.headers.get('content-type') || '';

        if (isPlaceholder || contentType.includes('image/svg+xml')) {
          setPreviewNotice(
            t('web.enterpriseFileViewer.storedFileBytesAreMissing'),
          );
          return;
        }

        setPreviewNotice(null);
      } catch {
        if (!cancelled) {
          setPreviewNotice(t('web.enterpriseFileViewer.unableToVerifyPreviewSource'));
        }
      }
    }

    void checkPreviewSource();

    return () => {
      cancelled = true;
    };
  }, [open, file, contentUrl, previewUrl]);

  useEffect(() => {
    setImageError(false);
    setZoomIndex(5);
  }, [file?.id]);

  if (!file) {
    return null;
  }

  const mime = String(file.mimeType ?? '')
    .toLowerCase()
    .trim();
  const ext = String(file.name ?? '')
    .split('.')
    .pop()
    ?.toLowerCase();

  const isImage =
    mime.startsWith('image/') ||
    ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg'].includes(ext ?? '');
  const isPdf = mime === 'application/pdf' || ext === 'pdf';
  const isOffice = ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'].includes(
    ext ?? '',
  );

  function openNewTab() {
    window.open(contentUrl, '_blank', 'noopener,noreferrer');
  }

  function downloadFile() {
    const a = document.createElement('a');
    a.href = contentUrl;
    a.download = file.name;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.click();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="h-[96vh]! w-[98vw]! max-w-350! overflow-hidden border-slate-700/70! bg-slate-950! p-0! text-white! shadow-2xl shadow-black/40! **:text-inherit!">
        <div className="flex items-center justify-between border-b border-slate-800/90 px-5 py-4">
          <DialogHeader>
            <DialogTitle className="text-white">
              {t('web.enterpriseFileViewer.enterpriseFileViewer')}
            </DialogTitle>
            <p className="text-sm text-slate-400">{file.name}</p>
          </DialogHeader>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              onClick={openNewTab}
              className="border-slate-700 bg-transparent text-white">
              <ExternalLink className="mr-2 h-4 w-4" />
              {t('web.enterpriseFileViewer.open')}
            </Button>
            <Button
              variant="outline"
              onClick={downloadFile}
              className="border-slate-700 bg-transparent text-white">
              <Download className="mr-2 h-4 w-4" />
              {t('web.files.download')}
            </Button>
            <Button
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="border-slate-700 bg-transparent text-white">
              <X className="h-4 w-4" />
            </Button>
          </div>
        </div>

        <div className="grid h-[calc(96vh-74px)] gap-0 lg:grid-cols-[1.6fr_1fr]">
          <div className="flex min-h-0 flex-col p-5">
            <div className="mb-4 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {isImage ? (
                  <ImageIcon className="h-4 w-4 text-cyan-300" />
                ) : (
                  <FileText className="h-4 w-4 text-cyan-300" />
                )}
                <Badge className="border-cyan-500/40 bg-cyan-500/10 text-cyan-100">
                  {file.mimeType || t('web.enterpriseFileViewer.unknownType')}
                </Badge>
              </div>

              {isImage ? (
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    onClick={() =>
                      setZoomIndex(index => Math.max(0, index - 1))
                    }
                    className="border-slate-700 bg-transparent text-white">
                    <ZoomOut className="h-4 w-4" />
                  </Button>
                  <span className="min-w-14 text-center text-sm text-slate-300">
                    {50 + zoomIndex * 10}%
                  </span>
                  <Button
                    variant="outline"
                    onClick={() =>
                      setZoomIndex(index =>
                        Math.min(zoomLevels.length - 1, index + 1),
                      )
                    }
                    className="border-slate-700 bg-transparent text-white">
                    <ZoomIn className="h-4 w-4" />
                  </Button>
                </div>
              ) : null}
            </div>

            {previewNotice ? (
              <div className="mb-3 rounded-lg border border-amber-600/60 bg-amber-950/35 px-3 py-2 text-sm text-amber-100">
                {previewNotice}
              </div>
            ) : null}

            <div className="min-h-0 flex-1 overflow-auto rounded-xl border border-slate-800/80 bg-slate-900/70 p-2">
              {isImage && !imageError ? (
                <img
                  src={contentUrl}
                  alt={file.name}
                  onError={() => setImageError(true)}
                  className={`mx-auto w-full max-h-[70vh] origin-top rounded-lg object-contain transition-transform ${zoomLevels[zoomIndex]}`}
                />
              ) : isPdf ? (
                <iframe
                  title={file.name}
                  src={contentUrl}
                  className="h-full min-h-[68vh] w-full rounded-lg border-0 bg-white"
                />
              ) : isOffice ? (
                <iframe
                  title={file.name}
                  src={previewUrl}
                  className="h-full min-h-[68vh] w-full rounded-lg border-0 bg-white"
                />
              ) : (
                <div className="flex h-96 flex-col items-center justify-center gap-4 text-center">
                  <FileText className="h-10 w-10 text-slate-300" />
                  <div>
                    <p className="text-lg font-semibold">{t('web.enterpriseFileViewer.previewUnavailable')}</p>
                    <p className="text-sm text-slate-400">
                      {t('web.enterpriseFileViewer.thisFileTypeCannotBe')}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      className="border-slate-700 bg-transparent text-white"
                      onClick={openNewTab}>
                      {t('web.enterpriseFileViewer.openFile')}
                    </Button>
                    <Button
                      variant="outline"
                      className="border-slate-700 bg-transparent text-white"
                      onClick={downloadFile}>
                      {t('web.files.download')}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="overflow-y-auto border-l border-slate-800/90 p-5">
            <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-300">
              {t('web.enterpriseFileViewer.fileDetails')}
            </h3>

            <div className="space-y-3 text-sm">
              <Meta label={t('web.files.name')} value={file.name} />
              <Meta label={t('web.enterpriseFileViewer.owner')} value={file.ownerName} />
              <Meta label={t('web.enterpriseFileViewer.folder')} value={file.folder} />
              <Meta label={t('web.advanced.type')} value={file.mimeType} />
              <Meta label={t('web.backendControls.size')} value={formatBytes(file.sizeBytes)} />
              <Meta
                label={t('web.files.modified')}
                value={new Date(file.updatedAt).toLocaleString()}
              />
              <Meta label={t('web.enterpriseFileViewer.sensitivity')} value={file.sensitivity} />
            </div>

            <Separator className="my-4 bg-white/10" />

            <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-300">
              {t('web.files.security')}
            </h3>
            <div className="flex flex-wrap gap-2">
              {file.encrypted ? (
                <SecurityBadge
                  icon={<Lock className="h-3.5 w-3.5" />}
                  label={t('web.files.encrypted')}
                />
              ) : null}
              {file.scanned ? (
                <SecurityBadge
                  icon={<ShieldCheck className="h-3.5 w-3.5" />}
                  label={t('web.enterpriseFileViewer.scanned')}
                />
              ) : null}
              {file.versioned ? (
                <SecurityBadge
                  icon={<RotateCcw className="h-3.5 w-3.5" />}
                  label={t('web.enterpriseFileViewer.versioned')}
                />
              ) : null}
              {file.shared ? (
                <SecurityBadge
                  icon={<Share2 className="h-3.5 w-3.5" />}
                  label={t('web.enterpriseFileViewer.shared')}
                />
              ) : null}
            </div>

            <Separator className="my-4 bg-white/10" />

            <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-300">
              {t('web.advanced.actions')}
            </h3>
            <div className="space-y-2">
              <Button
                variant="outline"
                className="w-full justify-start border-slate-700 bg-transparent text-white"
                onClick={downloadFile}>
                <Download className="mr-2 h-4 w-4" />
                {t('web.enterpriseFileViewer.downloadOriginal')}
              </Button>
              <Button
                variant="outline"
                className="w-full justify-start border-slate-700 bg-transparent text-white"
                onClick={() => onShare?.(file)}>
                <Share2 className="mr-2 h-4 w-4" />
                {t('web.enterpriseFileViewer.createSecureShare')}
              </Button>
              <Button
                variant="outline"
                className="w-full justify-start border-slate-700 bg-transparent text-white"
                onClick={() => onRestore?.(file)}>
                <RotateCcw className="mr-2 h-4 w-4" />
                {t('web.enterpriseFileViewer.restoreVersion')}
              </Button>
            </div>

            <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-100">
              <p className="font-semibold">{t('web.enterpriseFileViewer.zeroTrustNotice')}</p>
              <p className="mt-1 text-amber-200/90">
                {t('web.enterpriseFileViewer.thisPreviewIsLoggedFile')}
              </p>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Meta({label, value}: {label: string; value?: string | number}) {
  const {t} = useI18n();
  return (
    <div className="grid grid-cols-[96px_1fr] gap-3">
      <span className="text-slate-400">{label}</span>
      <span className="text-white">{value || t('web.enterpriseFileViewer.nA')}</span>
    </div>
  );
}

function SecurityBadge({icon, label}: {icon: React.ReactNode; label: string}) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2 py-1 text-xs text-cyan-100">
      {icon}
      {label}
    </span>
  );
}

function formatBytes(bytes: number) {
  if (!bytes) {
    return '0 B';
  }

  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = Math.floor(Math.log(bytes) / Math.log(1024));

  return `${(bytes / Math.pow(1024, index)).toFixed(1)} ${sizes[index]}`;
}
