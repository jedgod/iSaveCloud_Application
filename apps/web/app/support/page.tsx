'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Bell,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Eye,
  FileText,
  Headphones,
  List,
  Loader2,
  Lock,
  Mail,
  MessageCircle,
  Paperclip,
  Phone,
  PlaySquare,
  RefreshCw,
  Send,
  Shield,
  ShieldCheck,
  ThumbsDown,
  ThumbsUp,
  Upload,
  X,
} from 'lucide-react';
import {toast} from 'sonner';
import {AppShell} from '@/components/app-shell';
import {NotificationBell} from '@/components/notification-bell';
import {
  buildLiveApiUrl,
  liveRequest,
} from '@/lib/live-api-client';
import {useI18n} from '@/components/i18n-provider';

type SupportHome = {
  responseTime: string;
  priority: string;
  phone: string;
  email: string;
  liveSupportAvailable: boolean;
};
type Ticket = {
  id: string;
  subject: string;
  message: string;
  priority: string;
  status: string;
  attachmentCount: number;
  createdAt: string;
  updatedAt: string;
  attachments?: Attachment[];
};
type Attachment = {
  id: string;
  name: string;
  type: string;
  size: number;
  createdAt: string;
};
type ServiceStatus = {id: string; name: string; status: string};
type StatusPayload = {
  ok: boolean;
  checkedAt: string;
  services: ServiceStatus[];
};
type LiveState = 'ok' | 'refreshing' | 'error';
type AttachmentPayload = {
  name: string;
  type: string;
  size: number;
  data: string;
};

const panel =
  'rounded-xl border border-[#17304f] bg-gradient-to-br from-[#0b1a2d] to-[#071321] shadow-[0_12px_34px_rgba(0,0,0,.22)]';
const subjects = [
  'General Support',
  'Device Protection',
  'Lost Mode & Recovery',
  'Encrypted Backups',
  'Secure Files',
  'Account & Billing',
  'Security Concern',
];
const resourceCopy: Record<
  string,
  {title: string; description: string; steps: string[]}
> = {
  guide: {
    title: 'User Guide',
    description: 'Get started with iSaveCloud protection and recovery.',
    steps: [
      'Register every device you want to protect.',
      'Keep monitoring and encrypted backups enabled.',
      'Use My Devices for health checks and remote actions.',
    ],
  },
  faq: {
    title: 'Frequently Asked Questions',
    description: 'Quick answers to common support questions.',
    steps: [
      'Backups remain encrypted before leaving your device.',
      'Lost Mode can be activated from My Devices or Recovery.',
      'Support will never ask for your password or PIN.',
    ],
  },
  recovery: {
    title: 'Device Recovery Guide',
    description: 'Recommended actions for a missing or stolen device.',
    steps: [
      'Activate Lost Mode immediately.',
      'Review the last known location and preserve evidence.',
      'Contact local authorities before attempting physical recovery.',
    ],
  },
  security: {
    title: 'Security Best Practices',
    description: 'Keep your devices and cloud vault protected.',
    steps: [
      'Enable 2FA and biometric protection.',
      'Review active sessions regularly.',
      'Never share passwords, recovery codes, or PINs.',
    ],
  },
  videos: {
    title: 'Video Tutorials',
    description: 'Guided walkthroughs for core iSaveCloud workflows.',
    steps: [
      'Register and verify a trusted device.',
      'Create and restore an encrypted backup.',
      'Activate Lost Mode and generate a recovery report.',
    ],
  },
};

export default function SupportPage() {
  const {t, tx} = useI18n();
  const [support, setSupport] = useState<SupportHome | null>(null);
  const [system, setSystem] = useState<StatusPayload | null>(null);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [subject, setSubject] = useState('');
  const [priority, setPriority] = useState('normal');
  const [message, setMessage] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [selected, setSelected] = useState<Ticket | null>(null);
  const [resource, setResource] = useState<string | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const recentRef = useRef<HTMLElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const [refreshing, setRefreshing] = useState(false);
  const [syncError, setSyncError] = useState(false);
  const [statusFailed, setStatusFailed] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [flagged, setFlagged] = useState<Map<string, 'new' | 'updated'>>(new Map());
  const snapshot = useRef<Map<string, string> | null>(null);

  // `silent` = background refresh: no spinner state, no error toast every time. A request that is new, or whose status or
  // last-updated time changed since the previous load, is flagged for 30 seconds so a reply from the team is noticed.
  const load = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    const started = performance.now();
    const [home, status, requests] = await Promise.allSettled([
      liveRequest<SupportHome>('/mobile/support'),
      liveRequest<StatusPayload>('/mobile/support/status'),
      liveRequest<{tickets: Ticket[]}>('/mobile/support/tickets'),
    ]);
    setLatencyMs(Math.round(performance.now() - started));
    if (home.status === 'fulfilled') setSupport(home.value);
    else if (!silent) toast.error(t('web.support.supportContactInformationIsUnavailable'));
    if (status.status === 'fulfilled') {
      setSystem(status.value);
      setStatusFailed(false);
    } else {
      setStatusFailed(true);
    }
    if (requests.status === 'fulfilled') {
      const next = requests.value.tickets;
      if (snapshot.current) {
        const marks = new Map<string, 'new' | 'updated'>();
        for (const ticket of next) {
          const before = snapshot.current.get(ticket.id);
          if (before === undefined) marks.set(ticket.id, 'new');
          else if (before !== `${ticket.status}|${ticket.updatedAt}`) marks.set(ticket.id, 'updated');
        }
        if (marks.size) {
          setFlagged(previous => new Map([...previous, ...marks]));
          window.setTimeout(
            () =>
              setFlagged(previous => {
                const copy = new Map(previous);
                marks.forEach((_, id) => copy.delete(id));
                return copy;
              }),
            30000,
          );
        }
      }
      snapshot.current = new Map(next.map(ticket => [ticket.id, `${ticket.status}|${ticket.updatedAt}`]));
      setTickets(next);
    } else if (!silent) toast.error(t('web.support.unableToLoadSupportRequests'));
    const anyOk = [home, status, requests].some(result => result.status === 'fulfilled');
    setSyncError(!anyOk);
    if (anyOk) setUpdatedAt(Date.now());
    setLoading(false);
    setRefreshing(false);
  }, []);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedResource = params.get('resource');
    if (requestedResource && resourceCopy[requestedResource]) {
      setResource(requestedResource);
    }
    if (params.get('compose') === '1') {
      setSubject('General Support');
      window.setTimeout(() => {
        formRef.current?.scrollIntoView({behavior: 'smooth', block: 'start'});
        document.getElementById('support-details')?.focus();
      }, 250);
    }
    void load();
    // Re-check every 30 seconds while the tab is visible, and as soon as it becomes visible again.
    const tick = () => {
      if (!document.hidden) void load(true);
    };
    const timer = window.setInterval(tick, 30000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [load]);

  function addFiles(input: FileList | File[]) {
    const next = Array.from(input);
    const allowed = new Set([
      'image/jpeg',
      'image/png',
      'application/pdf',
      'text/plain',
      'application/zip',
      'application/x-zip-compressed',
    ]);
    if (next.some(file => !allowed.has(file.type))) {
      toast.error(t('web.support.onlyJpgPngPdfTxt'));
      return;
    }
    if (next.some(file => file.size > 5 * 1024 * 1024)) {
      toast.error(t('web.support.eachAttachmentMustBe5'));
      return;
    }
    const combined = [...files, ...next].filter(
      (file, index, all) =>
        all.findIndex(
          item => item.name === file.name && item.size === file.size,
        ) === index,
    );
    if (combined.length > 5) {
      toast.error(t('web.support.attachNoMoreThan5'));
      return;
    }
    if (combined.reduce((sum, file) => sum + file.size, 0) > 25 * 1024 * 1024) {
      toast.error(t('web.support.totalAttachmentSizeCannotExceed'));
      return;
    }
    setFiles(combined);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!subject) {
      toast.error(t('web.support.selectASupportSubject'));
      return;
    }
    if (message.trim().length < 10) {
      toast.error(t('web.support.enterAtLeast10Characters'));
      return;
    }
    setSubmitting(true);
    try {
      const attachments = await Promise.all(files.map(fileToPayload));
      const result = await liveRequest<{ticket: Ticket}>(
        '/mobile/support/tickets',
        {
          method: 'POST',
          body: JSON.stringify({
            subject,
            message: message.trim(),
            priority,
            attachments,
          }),
        },
      );
      snapshot.current?.set(result.ticket.id, `${result.ticket.status}|${result.ticket.updatedAt}`);
      setTickets(current => [result.ticket, ...current]);
      setSubject('');
      setPriority('normal');
      setMessage('');
      setFiles([]);
      toast.success(`Support request ${ticketNumber(result.ticket)} created`);
    } catch (error: any) {
      toast.error(readError(error, t('web.support.unableToSubmitSupportRequest')));
    } finally {
      setSubmitting(false);
    }
  }

  async function openTicket(ticket: Ticket) {
    setSelected(ticket);
    setDetailLoading(true);
    try {
      const data = await liveRequest<{ticket: Ticket}>(
        `/mobile/support/tickets/${encodeURIComponent(ticket.id)}`,
      );
      setSelected(data.ticket);
    } catch (error: any) {
      toast.error(readError(error, t('web.support.unableToLoadRequestDetails')));
    } finally {
      setDetailLoading(false);
    }
  }

  async function downloadAttachment(ticketId: string, attachment: Attachment) {
    try {
      const response = await fetch(
        buildLiveApiUrl(
          `/mobile/support/tickets/${encodeURIComponent(
            ticketId,
          )}/attachments/${encodeURIComponent(attachment.id)}`,
        ),
        {credentials: 'same-origin'},
      );
      if (!response.ok) throw new Error(await response.text());
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = attachment.name;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error: any) {
      toast.error(readError(error, t('web.support.unableToDownloadAttachment')));
    }
  }

  function startLiveSupport() {
    setSubject('General Support');
    formRef.current?.scrollIntoView({behavior: 'smooth', block: 'start'});
    setTimeout(() => document.getElementById('support-details')?.focus(), 350);
    toast.info(t('web.support.describeYourIssueAndOur'));
  }

  const operational =
    !statusFailed &&
    Boolean(system?.ok) &&
    Boolean(system?.services.every(item => item.status === 'operational'));
  const liveState: LiveState = syncError ? 'error' : refreshing ? 'refreshing' : 'ok';
  return (
    <AppShell
      backgroundClassName="bg-[#030b16] text-white"
      contentClassName="mx-auto flex max-w-[1680px] flex-col gap-5 p-4 lg:p-6 xl:h-screen xl:max-w-none xl:gap-2.5 xl:overflow-hidden xl:px-6 xl:py-3">
      <header className="relative overflow-hidden xl:shrink-0">
        <div className="pointer-events-none absolute inset-x-1/2 top-0 h-40 w-[900px] -translate-x-1/2 opacity-25 [background:repeating-radial-gradient(ellipse_at_center,transparent_0_22px,#145ea8_23px_24px,transparent_25px_47px)] xl:hidden" />
        <div className="relative flex flex-col justify-between gap-5 lg:flex-row xl:items-center xl:gap-3">
          <div className="xl:flex xl:items-center xl:gap-3">
            <Link
              href="/dashboard"
              className="inline-flex text-slate-500 hover:text-white">
              <ArrowLeft size={19} />
            </Link>
            <div>
              <h1 className="mt-3 text-4xl font-black xl:mt-0 xl:text-xl">{t('web.support.supportCenter')}</h1>
              <p className="mt-2 text-base text-slate-300 xl:mt-0 xl:hidden xl:text-xs 2xl:block">
                {t('web.support.weReHereToHelp')}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-start gap-3 xl:items-center xl:gap-2">
            <LivePill
              state={liveState}
              updatedAt={updatedAt}
              onRefresh={() => void load(true)}
            />
            <button
              onClick={() =>
                document
                  .getElementById('system-status')
                  ?.scrollIntoView({behavior: 'smooth'})
              }
              className={`${panel} flex h-12 items-center gap-2 px-5 text-sm font-semibold xl:h-9 xl:px-3 xl:text-xs`}>
              <span
                className={`h-2 w-2 rounded-full ${
                  operational ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />{' '}
              {t('web.support.systemStatus')}
            </button>
            <div className="mt-3 xl:mt-0"><NotificationBell iconClassName="h-5 w-5" className="relative p-1 text-slate-300 hover:text-white" /></div>
          </div>
        </div>
      </header>

      <section className="grid gap-4 md:grid-cols-3 xl:shrink-0 xl:gap-2.5">
        <Contact
          icon={<Headphones />}
          title={t('web.support.liveSupport')}
          text={t('web.support.chatWithOurSupportTeam')}
          value={
            support?.liveSupportAvailable
              ? 'Available 24/7'
              : 'Currently unavailable'
          }
          tone="cyan"
          click={startLiveSupport}
        />
        <Contact
          icon={<Phone />}
          title={t('web.support.callUs')}
          text={t('web.support.speakWithASpecialist')}
          value={support?.phone || 'Loading…'}
          tone="green"
          href={
            support?.phone
              ? `tel:${support.phone.replace(/[^+\d]/g, '')}`
              : undefined
          }
        />
        <Contact
          icon={<Mail />}
          title={t('web.support.emailSupport')}
          text={t('web.support.getHelpByEmail')}
          value={support?.email || 'Loading…'}
          tone="purple"
          href={support?.email ? `mailto:${support.email}` : undefined}
        />
      </section>

      <div className="grid gap-5 xl:min-h-0 xl:flex-1 xl:grid-cols-[1.05fr_1fr_.8fr] xl:gap-2.5 2xl:grid-cols-[1.1fr_1fr_.75fr]">
        <form
          ref={formRef}
          onSubmit={event => void submit(event)}
          className={`${panel} flex flex-col overflow-hidden xl:min-h-0`}>
          <div className="p-6 xl:flex xl:min-h-0 xl:flex-1 xl:flex-col xl:p-3">
            <div className="flex items-start justify-between gap-4 xl:shrink-0">
              <div>
                <h2 className="text-lg font-black xl:text-base">{t('web.support.createASupportRequest')}</h2>
                <p className="mt-1 text-sm text-slate-400 xl:mt-0 xl:text-xs">
                  {t('web.support.ourTeamWillRespondAs')}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  recentRef.current?.scrollIntoView({behavior: 'smooth'})
                }
                className="flex items-center gap-2 rounded-lg border border-[#294260] px-4 py-2 text-xs xl:hidden">
                <List size={15} /> {t('web.support.viewMyRequests')}
              </button>
            </div>
            <div className="mt-6 grid gap-4 md:grid-cols-[1fr_260px] xl:mt-1 xl:shrink-0 xl:grid-cols-[1fr_140px] xl:gap-2">
              <Field label={t('web.support.subject')}>
                <select
                  value={subject}
                  onChange={event => setSubject(event.target.value)}
                  className={inputClass}>
                  <option value="">{t('web.support.selectASubject')}</option>
                  {subjects.map(item => (
                    <option key={item}>{item}</option>
                  ))}
                </select>
              </Field>
              <Field label={t('web.support.priority')}>
                <select
                  value={priority}
                  onChange={event => setPriority(event.target.value)}
                  className={inputClass}>
                  <option value="low">{t('web.support.low')}</option>
                  <option value="normal">{t('web.support.normal')}</option>
                  <option value="high">{t('web.activity.high')}</option>
                  <option value="urgent">{t('web.support.urgentRecovery')}</option>
                </select>
              </Field>
            </div>
            <Field label={t('web.support.details')} className="xl:flex xl:min-h-0 xl:flex-1 xl:flex-col">
              <textarea
                id="support-details"
                value={message}
                onChange={event => setMessage(event.target.value)}
                rows={5}
                placeholder={t('web.support.describeYourIssueInDetail')}
                className={`${inputClass} min-h-32 resize-y py-3 xl:min-h-16 xl:flex-1 xl:resize-none xl:py-2`}
              />
              <small className="mt-2 block text-xs text-slate-500 xl:hidden 2xl:block">
                {t('web.support.provideAsMuchInformationAs')}
              </small>
            </Field>
            <div className="mt-5 grid items-center gap-5 md:grid-cols-[1fr_280px] xl:mt-2 xl:shrink-0 xl:grid-cols-[1fr_130px] xl:gap-2 2xl:grid-cols-[1fr_170px]">
              <div
                onDragEnter={event => {
                  event.preventDefault();
                  setDragging(true);
                }}
                onDragOver={event => event.preventDefault()}
                onDragLeave={() => setDragging(false)}
                onDrop={event => {
                  event.preventDefault();
                  setDragging(false);
                  addFiles(event.dataTransfer.files);
                }}
                onClick={() => fileInput.current?.click()}
                className={`cursor-pointer rounded-lg border border-dashed p-4 xl:p-2 ${
                  dragging
                    ? 'border-blue-400 bg-blue-500/10'
                    : 'border-[#294260] bg-[#071321]'
                }`}>
                <div className="flex items-center gap-3 xl:gap-2">
                  <Upload size={20} className="shrink-0 text-blue-300" />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold">
                      {t('web.support.dragDropFilesOrClick')}
                    </p>
                    <p className="mt-1 text-[10px] text-slate-500 xl:mt-0">
                      {t('web.support.max5Files5Mb')}
                    </p>
                  </div>
                </div>
                {files.length ? (
                  <div className="mt-3 flex flex-wrap gap-2 xl:mt-1.5 xl:gap-1">
                    {files.map((file, index) => (
                      <button
                        type="button"
                        key={`${file.name}-${file.size}`}
                        onClick={event => {
                          event.stopPropagation();
                          setFiles(current =>
                            current.filter((_, i) => i !== index),
                          );
                        }}
                        className="rounded bg-blue-500/10 px-2 py-1 text-[10px] text-blue-300">
                        {file.name} {t('web.support.text')}
                      </button>
                    ))}
                  </div>
                ) : null}
                <input
                  ref={fileInput}
                  type="file"
                  multiple
                  accept=".jpg,.jpeg,.png,.pdf,.txt,.zip"
                  className="hidden"
                  onChange={event =>
                    event.target.files && addFiles(event.target.files)
                  }
                />
              </div>
              <button
                disabled={submitting}
                className="flex h-12 items-center justify-center gap-2 rounded-lg bg-blue-600 text-sm font-bold shadow-lg shadow-blue-600/20 disabled:opacity-50 xl:h-10 xl:whitespace-nowrap xl:px-1 xl:text-xs">
                {submitting ? (
                  <Loader2 className="animate-spin" size={17} />
                ) : (
                  <Send size={17} />
                )}{' '}
                {t('web.support.submitRequest')}
              </button>
            </div>
          </div>
          <div className="border-t border-[#17304f] px-6 py-4 text-xs text-slate-500 xl:shrink-0 xl:px-3 xl:py-1.5 xl:text-[11px]">
            <Lock size={14} className="mr-2 inline" />
            {t('web.support.allRequestsAreHandledSecurely')}
          </div>
        </form>

        <section ref={recentRef} className={`${panel} flex flex-col overflow-hidden xl:min-h-0`}>
          <div className="flex items-center gap-3 px-6 py-5 xl:shrink-0 xl:px-3 xl:py-2">
            <Lock className="text-blue-300 xl:h-4 xl:w-4" />
            <div className="min-w-0 flex-1">
              <h2 className="font-black xl:text-sm">{t('web.support.recentRequests')}</h2>
              <p className="text-xs text-slate-500 xl:hidden 2xl:block xl:text-[11px]">
                {t('web.support.trackTheStatusOfYour')}
              </p>
            </div>
            <button onClick={() => void load(true)} className="text-xs text-blue-400">
              {t('web.advanced.refresh')}
            </button>
          </div>
          <div className="overflow-x-auto xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
            <table className="w-full min-w-200 text-left text-xs xl:min-w-0">
              <thead className="sticky top-0 z-10 bg-[#102039] text-slate-400">
                <tr>
                  <th className="px-6 py-3 xl:hidden xl:px-2 xl:py-1.5 2xl:table-cell">{t('web.support.id')}</th>
                  <th className="px-3 py-3 xl:px-3 xl:py-1.5">{t('web.support.subject')}</th>
                  <th className="px-3 py-3 xl:px-2 xl:py-1.5">{t('web.advanced.status')}</th>
                  <th className="px-3 py-3 xl:hidden xl:px-2 xl:py-1.5 2xl:table-cell">{t('web.support.priority')}</th>
                  <th className="px-3 py-3 xl:px-2 xl:py-1.5">{t('web.caseOverview.lastUpdated')}</th>
                  <th className="px-6 py-3 text-right xl:px-2 xl:py-1.5">{t('web.advanced.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {tickets.slice(0, 20).map(ticket => (
                  <tr
                    key={ticket.id}
                    className={`border-t border-[#17304f] hover:bg-blue-500/5 ${flagged.has(ticket.id) ? 'bg-violet-500/10' : ''}`}>
                    <td className="px-6 py-4 xl:hidden xl:px-2 xl:py-1.5 2xl:table-cell">{ticketNumber(ticket)}</td>
                    <td className="px-3 py-4 font-medium xl:whitespace-nowrap xl:px-3 xl:py-1.5">
                      <span
                        title={ticket.priority}
                        className={`mr-2 hidden h-2 w-2 shrink-0 rounded-full xl:inline-block 2xl:hidden ${
                          ticket.priority === 'urgent'
                            ? 'bg-rose-400'
                            : ticket.priority === 'high'
                            ? 'bg-amber-400'
                            : 'bg-emerald-400'
                        }`}
                      />
                      <span className="inline-block max-w-40 truncate align-middle xl:max-w-20 2xl:max-w-56">{ticket.subject}</span>
                      {ticket.attachmentCount ? (
                        <Paperclip
                          size={12}
                          className="ml-2 inline text-blue-400"
                        />
                      ) : null}
                      {flagged.has(ticket.id) ? (
                        <span className="ml-2 rounded bg-violet-600 px-1.5 py-0.5 text-[9px] font-bold">
                          {tx(flagged.get(ticket.id) === 'new' ? 'NEW' : 'UPDATED')}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-3 py-4 xl:px-2 xl:py-1.5">
                      <Status value={ticket.status} />
                    </td>
                    <td className="px-3 py-4 xl:hidden xl:px-2 xl:py-1.5 2xl:table-cell">
                      <span
                        className={`mr-2 inline-block h-2 w-2 rounded-full ${
                          ticket.priority === 'urgent'
                            ? 'bg-rose-400'
                            : ticket.priority === 'high'
                            ? 'bg-amber-400'
                            : 'bg-emerald-400'
                        }`}
                      />
                      <span className="capitalize">{ticket.priority}</span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-4 text-slate-400 xl:px-2 xl:py-1.5 xl:text-[11px]">
                      <span className="xl:hidden 2xl:inline">{dateTime(ticket.updatedAt)}</span>
                      <span className="hidden xl:inline 2xl:hidden">{shortDate(ticket.updatedAt)}</span>
                    </td>
                    <td className="px-6 py-4 text-right xl:px-2 xl:py-1.5">
                      <button
                        onClick={() => void openTicket(ticket)}
                        className="rounded-lg border border-[#294260] p-2 xl:p-1.5">
                        <Eye size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
                {!tickets.length ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-6 py-12 text-center text-slate-500 xl:py-6">
                      {t('web.support.noSupportRequestsYetSubmit')}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>

        <aside className="flex min-h-0 flex-col gap-5 xl:gap-2.5 xl:overflow-y-auto">
          <RequestInsights tickets={tickets} />
          <section className={`${panel} p-5 xl:shrink-0 xl:p-3`}>
            <h2 className="flex items-center gap-3 font-black xl:text-sm">
              <BookOpen className="text-blue-300 xl:h-4 xl:w-4" /> {t('web.support.helpResources')}
            </h2>
            <div className="mt-3 xl:mt-1">
              <Resource
                icon={<BookOpen />}
                title={t('web.support.userGuide')}
                desc={t('web.support.stepByStepInstructionsAnd')}
                tone="blue"
                click={() => setResource('guide')}
              />
              <Resource
                icon={<CircleHelp />}
                title={t('web.support.faqs')}
                desc={t('web.support.findAnswersToCommonQuestions')}
                tone="green"
                click={() => setResource('faq')}
              />
              <Resource
                icon={<Shield />}
                title={t('web.support.deviceRecoveryGuide')}
                desc={t('web.support.recoverYourDeviceOrData')}
                tone="orange"
                click={() => setResource('recovery')}
              />
              <Resource
                icon={<ShieldCheck />}
                title={t('web.support.securityBestPractices')}
                desc={t('web.support.keepYourDevicesAndData')}
                tone="purple"
                click={() => setResource('security')}
              />
              <Resource
                icon={<PlaySquare />}
                title={t('web.support.videoTutorials')}
                desc={t('web.support.watchAndLearn')}
                tone="pink"
                click={() => setResource('videos')}
              />
            </div>
          </section>
          <section id="system-status" className={`${panel} p-5 xl:shrink-0 xl:p-3`}>
            <div className="flex items-center">
              <div className="flex-1">
                <h2 className="font-black xl:text-sm">{t('web.support.systemStatus')}</h2>
                <p
                  className={`mt-1 text-xs xl:mt-0 ${
                    statusFailed
                      ? 'text-red-400'
                      : operational
                      ? 'text-emerald-400'
                      : 'text-amber-400'
                  }`}>
                  {statusFailed
                    ? tx('Cannot reach the server')
                    : operational
                    ? t('web.support.allSystemsOperational')
                    : t('web.support.statusCheckInProgress')}
                </p>
              </div>
              <button
                onClick={() => void load(true)}
                className="text-xs text-blue-400">
                {loading || refreshing ? (
                  <RefreshCw className="animate-spin" size={15} />
                ) : (
                  t('web.advanced.refresh')
                )}
              </button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-4 xl:mt-1.5 xl:gap-x-3 xl:gap-y-1">
              {(system?.services || fallbackServices).map(service => (
                <div key={service.id} className="flex gap-2">
                  <span
                    className={`grid h-6 w-6 shrink-0 place-items-center rounded-full xl:h-5 xl:w-5 ${
                      statusFailed
                        ? 'bg-red-500/10 text-red-400'
                        : 'bg-emerald-500/10 text-emerald-400'
                    }`}>
                    {statusFailed ? <X size={13} /> : <Check size={14} />}
                  </span>
                  <span className="min-w-0">
                    <b className="block truncate text-[10px]">{service.name}</b>
                    <small
                      className={`text-[10px] capitalize [@media(max-height:820px)]:xl:hidden ${
                        statusFailed ? 'text-red-400' : 'text-emerald-400'
                      }`}>
                      {statusFailed ? tx('unreachable') : service.status}
                    </small>
                  </span>
                </div>
              ))}
            </div>
            <StatusMeta checkedAt={system?.checkedAt} latencyMs={latencyMs} />
          </section>
        </aside>
      </div>

      {selected ? (
        <Modal title={ticketNumber(selected)} close={() => setSelected(null)}>
          {detailLoading ? (
            <div className="grid h-44 place-items-center">
              <Loader2 className="animate-spin text-blue-400" />
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Info label={t('web.support.subject')} value={selected.subject} />
                <Info label={t('web.advanced.status')} value={displayStatus(selected.status)} />
                <Info label={t('web.support.priority')} value={selected.priority} />
                <Info
                  label={t('web.caseOverview.lastUpdated')}
                  value={dateTime(selected.updatedAt)}
                />
              </div>
              <div className="rounded-lg bg-[#06111f] p-4 text-sm leading-6 text-slate-300">
                {tx(selected.message)}
              </div>
              {['resolved', 'closed', 'done'].includes(String(selected.status).toLowerCase()) ? (
                <RateRequest ticketId={selected.id} />
              ) : null}
              {selected.attachments?.length ? (
                <div>
                  <h3 className="mb-2 text-xs font-bold">{t('web.support.attachments')}</h3>
                  {selected.attachments.map(attachment => (
                    <button
                      key={attachment.id}
                      onClick={() =>
                        void downloadAttachment(selected.id, attachment)
                      }
                      className="mb-2 flex w-full items-center gap-3 rounded-lg border border-[#294260] p-3 text-left">
                      <FileText size={17} className="text-blue-400" />
                      <span className="flex-1 truncate text-xs">
                        {attachment.name}
                      </span>
                      <small className="text-slate-500">
                        {formatBytes(attachment.size)}
                      </small>
                    </button>
                  ))}
                </div>
              ) : null}
            </>
          )}
        </Modal>
      ) : null}
      {resource && resourceCopy[resource] ? (
        <Modal
          title={tx(resourceCopy[resource].title)}
          close={() => setResource(null)}>
          <p className="text-sm text-slate-400">
            {tx(resourceCopy[resource].description)}
          </p>
          <ol className="space-y-3">
            {resourceCopy[resource].steps.map((step, index) => (
              <li
                key={step}
                className="flex gap-3 rounded-lg bg-[#06111f] p-3 text-sm">
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-blue-600 text-xs font-bold">
                  {index + 1}
                </span>
                {step}
              </li>
            ))}
          </ol>
          <Link
            href={
              resource === 'recovery'
                ? '/recovery'
                : resource === 'security'
                ? '/protection'
                : '/dashboard'
            }
            className="flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-3 text-sm font-bold">
            {t('web.support.openRelatedCenter')} <ChevronRight size={15} />
          </Link>
        </Modal>
      ) : null}
    </AppShell>
  );
}

const inputClass =
  'mt-2 min-h-11 w-full rounded-lg border border-[#294260] bg-[#050e1a] px-3 text-sm text-white outline-none focus:border-blue-500 xl:mt-1 xl:min-h-9 xl:text-xs';
const fallbackServices = [
  {id: 'authentication', name: 'Authentication Service', status: 'checking'},
  {id: 'backup', name: 'Backup Service', status: 'checking'},
  {id: 'recovery', name: 'Recovery Service', status: 'checking'},
  {id: 'files', name: 'File Storage', status: 'checking'},
];
function Contact({
  icon,
  title,
  text,
  value,
  tone,
  click,
  href,
}: {
  icon: ReactNode;
  title: string;
  text: string;
  value: string;
  tone: string;
  click?: () => void;
  href?: string;
}) {
  const {tx} = useI18n();
  const colors: Record<string, string> = {
    cyan: 'bg-cyan-500/15 text-cyan-400',
    green: 'bg-emerald-500/15 text-emerald-400',
    purple: 'bg-purple-500/15 text-purple-400',
  };
  const content = (
    <>
      <span
        className={`grid h-16 w-16 shrink-0 place-items-center rounded-xl xl:h-10 xl:w-10 ${colors[tone]}`}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <b className="block xl:text-sm">{tx(title)}</b>
        <small className="mt-1 block truncate text-sm text-slate-400 xl:mt-0 xl:text-xs">{tx(text)}</small>
        <em
          className={`mt-2 block truncate text-xs not-italic xl:mt-0 ${
            tone === 'purple' ? 'text-purple-400' : 'text-emerald-400'
          }`}>
          {value}
        </em>
      </span>
      <ChevronRight className="shrink-0 text-slate-500" />
    </>
  );
  return href ? (
    <a
      href={href}
      className={`${panel} flex items-center gap-4 p-5 hover:border-blue-500/40 xl:gap-3 xl:px-3 xl:py-2`}>
      {content}
    </a>
  ) : (
    <button
      onClick={click}
      className={`${panel} flex items-center gap-4 p-5 text-left hover:border-blue-500/40 xl:gap-3 xl:px-3 xl:py-2`}>
      {content}
    </button>
  );
}
function Resource({
  icon,
  title,
  desc,
  tone,
  click,
}: {
  icon: ReactNode;
  title: string;
  desc: string;
  tone: string;
  click: () => void;
}) {
  const {tx} = useI18n();
  const colors: Record<string, string> = {
    blue: 'bg-blue-500/15 text-blue-400',
    green: 'bg-emerald-500/15 text-emerald-400',
    orange: 'bg-amber-500/15 text-amber-400',
    purple: 'bg-purple-500/15 text-purple-400',
    pink: 'bg-pink-500/15 text-pink-400',
  };
  return (
    <button
      onClick={click}
      className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-white/5 xl:p-1">
      <span
        className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg xl:h-8 xl:w-8 ${colors[tone]}`}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <b className="block text-xs">{tx(title)}</b>
        <small className="block truncate text-[10px] text-slate-500 [@media(max-height:820px)]:xl:hidden">
          {desc}
        </small>
      </span>
      <ChevronRight size={16} className="text-slate-500" />
    </button>
  );
}
function Field({label, children, className = ''}: {label: string; children: ReactNode; className?: string}) {
  const {tx} = useI18n();
  return (
    <label className={`mt-5 block text-xs font-semibold xl:mt-2 ${className}`}>
      {tx(label)}
      {children}
    </label>
  );
}
function Status({value}: {value: string}) {
  const {tx} = useI18n();
  const text = displayStatus(value);
  const tone =
    value === 'closed' || value === 'resolved'
      ? 'bg-emerald-500/10 text-emerald-400'
      : value === 'open' || value === 'in_progress'
      ? 'bg-blue-500/10 text-blue-400'
      : 'bg-amber-500/10 text-amber-400';
  return (
    <span
      className={`whitespace-nowrap rounded-full px-3 py-1 text-[10px] font-semibold xl:px-2 xl:py-0.5 ${tone}`}>
      {tx(text)}
    </span>
  );
}
function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const {tx} = useI18n();
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/75 p-4 backdrop-blur-sm">
      <section
        className={`${panel} max-h-[90vh] w-full max-w-xl overflow-y-auto p-6`}>
        <header className="mb-5 flex items-center">
          <h2 className="flex-1 text-xl font-black">{tx(title)}</h2>
          <button onClick={close}>
            <X />
          </button>
        </header>
        <div className="space-y-4">{children}</div>
      </section>
    </div>
  );
}
function Info({label, value}: {label: string; value: string}) {
  const {tx} = useI18n();
  return (
    <div className="rounded-lg bg-[#06111f] p-3">
      <p className="text-[10px] text-slate-500">{tx(label)}</p>
      <p className="mt-1 truncate text-xs font-semibold capitalize">{value}</p>
    </div>
  );
}
function ticketNumber(ticket: Ticket) {
  const year = new Date(ticket.createdAt || Date.now()).getFullYear();
  return `#SR-${year}-${String(ticket.id)
    .replace(/-/g, '')
    .slice(-6)
    .toUpperCase()}`;
}
function displayStatus(value: string) {
  const status = String(value || 'open').toLowerCase();
  if (status === 'open' || status === 'in_progress') return 'In Progress';
  if (status === 'resolved') return 'Resolved';
  if (status === 'closed') return 'Closed';
  return status.replace(/_/g, ' ').replace(/\b\w/g, char => char.toUpperCase());
}
function dateTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      });
}
function shortDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString(undefined, {month: 'short', day: 'numeric'});
}
function formatBytes(value: number) {
  if (!value) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const index = Math.min(3, Math.floor(Math.log(value) / Math.log(1024)));
  return `${(value / 1024 ** index).toFixed(index > 1 ? 1 : 0)} ${
    units[index]
  }`;
}
function fileToPayload(file: File): Promise<AttachmentPayload> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Unable to read ${file.name}`));
    reader.onload = () =>
      resolve({
        name: file.name,
        type: file.type,
        size: file.size,
        data: String(reader.result),
      });
    reader.readAsDataURL(file);
  });
}
function readError(error: any, fallback: string) {
  const raw = error instanceof Error ? error.message : '';
  try {
    return JSON.parse(raw)?.error || fallback;
  } catch {
    return raw || fallback;
  }
}

// Re-renders the component on an interval so relative times stay current.
function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}
function ago(seconds: number) {
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/**
 * Honest refresh indicator. Support tickets are NOT pushed by the server (there is no ticket event on the stream), so this does not say LIVE:
 * it says the page re-checks every 30 seconds and when the tab becomes visible, and shows when it last succeeded.
 */
function LivePill({
  state,
  updatedAt,
  onRefresh,
}: {
  state: LiveState;
  updatedAt: number | null;
  onRefresh: () => void;
}) {
  const {tx} = useI18n();
  const now = useNow(1000);
  const seconds = updatedAt ? Math.max(0, Math.round((now - updatedAt) / 1000)) : null;
  const style = {
    ok: {dot: 'bg-green-400', text: 'text-green-300', border: 'border-green-500/30', label: 'AUTO-REFRESH 30s'},
    refreshing: {dot: 'bg-blue-400', text: 'text-blue-300', border: 'border-blue-500/30', label: 'REFRESHING'},
    error: {dot: 'bg-red-400', text: 'text-red-300', border: 'border-red-500/30', label: 'OFFLINE'},
  }[state];
  return (
    <div
      className={`flex h-12 items-center gap-2 rounded-lg border ${style.border} bg-[#071321] px-3 text-xs xl:h-9`}
      title={tx('Support requests are checked every 30 seconds and when you return to this tab.')}>
      <span className="relative flex h-2.5 w-2.5">
        {state !== 'error' ? (
          <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${style.dot}`} />
        ) : null}
        <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${style.dot}`} />
      </span>
      <b className={`tracking-wide ${style.text}`}>{style.label}</b>
      <span className="hidden text-slate-400 2xl:inline">
        {seconds === null ? tx('loading…') : `${tx('Updated')} ${ago(seconds)}`}
      </span>
      <button
        onClick={onRefresh}
        aria-label={tx('Refresh now')}
        title={tx('Refresh now')}
        className="rounded p-0.5 text-slate-300 hover:bg-white/10">
        <RefreshCw className={`h-3.5 w-3.5 ${state === 'refreshing' ? 'animate-spin' : ''}`} />
      </button>
    </div>
  );
}

function StatusMeta({checkedAt, latencyMs}: {checkedAt?: string; latencyMs: number | null}) {
  const {tx} = useI18n();
  const now = useNow(1000);
  const checked = checkedAt ? new Date(checkedAt).getTime() : NaN;
  const seconds = Number.isNaN(checked) ? null : Math.max(0, Math.round((now - checked) / 1000));
  return (
    <p className="mt-3 text-[10px] leading-snug text-slate-500 xl:mt-1.5">
      {seconds === null ? tx('Not checked yet') : `${tx('Checked')} ${ago(seconds)}`}
      {latencyMs === null ? '' : ` · ${latencyMs} ms`} · {tx('Reflects the API and database; individual services are not probed separately.')}
    </p>
  );
}

function Sparkline({series, color}: {series: number[]; color: string}) {
  const max = Math.max(1, ...series), width = 200, height = 40, step = width / (series.length - 1);
  const points = series.map((value, index) => `${(index * step).toFixed(1)},${(height - 4 - (value / max) * (height - 8)).toFixed(1)}`).join(' ');
  return (
    <svg className="h-8 w-full xl:h-7" viewBox="0 0 200 40" preserveAspectRatio="none" role="img" aria-label={`Requests created per day: ${series.join(', ')}`}>
      <polygon fill={color} opacity=".14" points={`0,${height} ${points} ${width},${height}`} />
      <polyline fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" points={points} />
    </svg>
  );
}

/** Charts computed from the account's real support requests. */
function RequestInsights({tickets}: {tickets: Ticket[]}) {
  const {tx} = useI18n();
  const now = useNow(1000);
  const stats = useMemo(() => {
    const status = {open: 0, resolved: 0, closed: 0};
    const priority: Record<string, number> = {low: 0, normal: 0, high: 0, urgent: 0};
    for (const ticket of tickets) {
      const value = String(ticket.status || 'open').toLowerCase();
      if (value === 'resolved') status.resolved += 1;
      else if (value === 'closed') status.closed += 1;
      else status.open += 1;
      const level = String(ticket.priority || 'normal').toLowerCase();
      priority[level] = (priority[level] || 0) + 1;
    }
    const dayMs = 86400000, end = new Date().setHours(23, 59, 59, 999), start = end - 14 * dayMs;
    const series = Array<number>(14).fill(0);
    let latest = 0;
    for (const ticket of tickets) {
      const created = new Date(ticket.createdAt).getTime();
      if (!Number.isNaN(created) && created > start && created <= end) series[Math.min(13, Math.floor((created - start) / dayMs))] += 1;
      const updated = new Date(ticket.updatedAt).getTime();
      if (!Number.isNaN(updated)) latest = Math.max(latest, updated);
    }
    return {status, priority, series, latest};
  }, [tickets]);
  const total = tickets.length;
  const slices: Array<[string, number, string]> = [
    ['Open / in progress', stats.status.open, '#3b82f6'],
    ['Resolved', stats.status.resolved, '#22c55e'],
    ['Closed', stats.status.closed, '#64748b'],
  ];
  let cursor = 0;
  const stops = total ? slices.map(([, count, color]) => { const start = cursor; cursor += (count / total) * 100; return `${color} ${start}% ${cursor}%`; }).join(',') : '#193650 0 100%';
  const levels: Array<[string, string]> = [['low', '#22c55e'], ['normal', '#38bdf8'], ['high', '#f59e0b'], ['urgent', '#ef4444']];
  return (
    <section className="rounded-xl border border-[#17304f] bg-gradient-to-br from-[#0b1a2d] to-[#071321] p-5 shadow-[0_12px_34px_rgba(0,0,0,.22)] xl:shrink-0 xl:p-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-black xl:text-sm">{tx('Request insights')}</h2>
        <span className="text-[10px] text-slate-500">
          {stats.latest ? `${tx('Last activity')} ${ago(Math.max(0, Math.round((now - stats.latest) / 1000)))}` : ''}
        </span>
      </div>
      <div className="mt-3 flex items-center gap-3 xl:mt-1.5">
        <div className="grid h-20 w-20 shrink-0 place-items-center rounded-full p-2 xl:h-14 xl:w-14 xl:p-1.5" style={{background: `conic-gradient(${stops})`}}>
          <div className="grid h-full w-full place-items-center rounded-full bg-[#071321] text-center"><b className="text-lg xl:text-sm">{total}</b></div>
        </div>
        <ul className="min-w-0 flex-1 space-y-0.5 text-[11px]">
          {slices.map(([label, count, color]) => (
            <li key={label} className="flex items-center gap-1.5"><i className="h-2 w-2 shrink-0 rounded-full" style={{background: color}} /><span className="truncate text-slate-300">{tx(label)}</span><b className="ml-auto">{count}</b></li>
          ))}
        </ul>
      </div>
      <div className="mt-3 xl:mt-1.5">
        <Sparkline series={stats.series} color="#3b82f6" />
        <p className="text-[10px] text-slate-500">{tx('Requests created, last 14 days')}</p>
      </div>
      <div className="mt-2 xl:mt-1">
        <div className="flex h-1.5 overflow-hidden rounded bg-[#193650]" role="img" aria-label="Requests by priority">
          {levels.map(([level, color]) => (stats.priority[level] ? <span key={level} className="h-full transition-all duration-500" style={{width: `${(stats.priority[level] / Math.max(1, total)) * 100}%`, background: color}} /> : null))}
        </div>
        <p className="mt-1 flex flex-wrap gap-x-2 text-[10px] text-slate-500">
          {levels.map(([level, color]) => <span key={level} className="flex items-center gap-1"><i className="h-1.5 w-1.5 rounded-full" style={{background: color}} />{tx(level)} {stats.priority[level] || 0}</span>)}
        </p>
      </div>
    </section>
  );
}

/**
 * Thumbs up / down on a solved request (GET /support/ticket-ratings, POST /support/tickets/:id/rating). The rating goes to the
 * staff member who handled the request and shows in their Staff User Mgt coaching figures; it can be changed later.
 */
function RateRequest({ticketId}: {ticketId: string}): React.JSX.Element {
  const [rating, setRating] = useState<1 | -1 | null>(null);
  const [comment, setComment] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    liveRequest<{ratings: Array<{ticketId: string; rating: 1 | -1; comment: string | null}>}>('/support/ticket-ratings')
      .then(result => {
        const mine = result.ratings.find(item => item.ticketId === ticketId);
        if (live && mine) { setRating(mine.rating); setComment(mine.comment ?? ''); setSaved(true); }
      })
      .catch(() => {});
    return () => { live = false; };
  }, [ticketId]);
  const save = async (value: 1 | -1) => {
    setBusy(true);
    try {
      await liveRequest(`/support/tickets/${encodeURIComponent(ticketId)}/rating`, {method: 'POST', body: JSON.stringify({rating: value, comment: comment.trim() || undefined})});
      setRating(value);
      setSaved(true);
      toast.success('Thanks for your feedback.');
    } catch {
      toast.error('Your rating could not be saved. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="rounded-lg border border-[#294260] p-3">
      <p className="text-sm font-semibold">How did we do?</p>
      <p className="mb-2 text-xs text-slate-400">{saved ? 'You rated this request. You can change your rating.' : 'Rate the help you received with this request.'}</p>
      <textarea
        value={comment}
        onChange={event => setComment(event.target.value)}
        maxLength={500}
        rows={2}
        placeholder="Comment (optional)"
        aria-label="Comment"
        className="mb-2 w-full rounded-lg border border-[#294260] bg-[#06111f] px-3 py-2 text-sm"
      />
      <div className="flex gap-2">
        <button type="button" disabled={busy} aria-pressed={rating === 1} onClick={() => void save(1)} className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm ${rating === 1 ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200' : 'border-[#294260] hover:bg-white/5'}`}>
          <ThumbsUp size={15} /> Helpful
        </button>
        <button type="button" disabled={busy} aria-pressed={rating === -1} onClick={() => void save(-1)} className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-sm ${rating === -1 ? 'border-rose-400 bg-rose-500/20 text-rose-200' : 'border-[#294260] hover:bg-white/5'}`}>
          <ThumbsDown size={15} /> Not helpful
        </button>
      </div>
    </div>
  );
}
