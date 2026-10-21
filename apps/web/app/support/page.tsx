'use client';

import {
  useCallback,
  useEffect,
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
  Upload,
  X,
} from 'lucide-react';
import {toast} from 'sonner';
import {AppShell} from '@/components/app-shell';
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

  const load = useCallback(async () => {
    setLoading(true);
    const [home, status, requests] = await Promise.allSettled([
      liveRequest<SupportHome>('/mobile/support'),
      liveRequest<StatusPayload>('/mobile/support/status'),
      liveRequest<{tickets: Ticket[]}>('/mobile/support/tickets'),
    ]);
    if (home.status === 'fulfilled') setSupport(home.value);
    else toast.error(t('web.support.supportContactInformationIsUnavailable'));
    if (status.status === 'fulfilled') setSystem(status.value);
    if (requests.status === 'fulfilled') setTickets(requests.value.tickets);
    else toast.error(t('web.support.unableToLoadSupportRequests'));
    setLoading(false);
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
    const timer = window.setInterval(() => void load(), 60000);
    return () => window.clearInterval(timer);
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
    Boolean(system?.ok) &&
    Boolean(system?.services.every(item => item.status === 'operational'));
  return (
    <AppShell
      backgroundClassName="bg-[#030b16] text-white"
      contentClassName="mx-auto max-w-[1680px] space-y-5 p-4 lg:p-6">
      <header className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-x-1/2 top-0 h-40 w-[900px] -translate-x-1/2 opacity-25 [background:repeating-radial-gradient(ellipse_at_center,transparent_0_22px,#145ea8_23px_24px,transparent_25px_47px)]" />
        <div className="relative flex flex-col justify-between gap-5 lg:flex-row">
          <div>
            <Link
              href="/dashboard"
              className="inline-flex text-slate-500 hover:text-white">
              <ArrowLeft size={19} />
            </Link>
            <h1 className="mt-3 text-4xl font-black">{t('web.support.supportCenter')}</h1>
            <p className="mt-2 text-base text-slate-300">
              {t('web.support.weReHereToHelp')}
            </p>
          </div>
          <div className="flex flex-wrap items-start gap-3">
            <div
              className={`${panel} flex min-w-64 items-center gap-3 px-4 py-3`}>
              <ShieldCheck size={32} className="text-emerald-400" />
              <div className="flex-1">
                <p className="text-[10px] text-slate-400">{t('web.settings.securityScore')}</p>
                <p className="text-sm font-bold">
                  96 <span className="font-normal text-slate-500">/ 100</span>{' '}
                  <em className="ml-2 not-italic text-emerald-400">
                    {t('web.dashboard.excellent')}
                  </em>
                </p>
                <div className="mt-2 h-1 rounded bg-slate-700">
                  <div className="h-full w-[96%] bg-emerald-400" />
                </div>
              </div>
            </div>
            <button
              onClick={() =>
                document
                  .getElementById('system-status')
                  ?.scrollIntoView({behavior: 'smooth'})
              }
              className={`${panel} flex h-12 items-center gap-2 px-5 text-sm font-semibold`}>
              <span
                className={`h-2 w-2 rounded-full ${
                  operational ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />{' '}
              {t('web.support.systemStatus')}
            </button>
            <Bell className="mt-3" size={20} />
          </div>
        </div>
      </header>

      <section className="grid gap-4 md:grid-cols-3">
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

      <div className="grid gap-5 xl:grid-cols-[1.7fr_.87fr]">
        <form
          ref={formRef}
          onSubmit={event => void submit(event)}
          className={`${panel} overflow-hidden`}>
          <div className="p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-black">{t('web.support.createASupportRequest')}</h2>
                <p className="mt-1 text-sm text-slate-400">
                  {t('web.support.ourTeamWillRespondAs')}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  recentRef.current?.scrollIntoView({behavior: 'smooth'})
                }
                className="flex items-center gap-2 rounded-lg border border-[#294260] px-4 py-2 text-xs">
                <List size={15} /> {t('web.support.viewMyRequests')}
              </button>
            </div>
            <div className="mt-6 grid gap-4 md:grid-cols-[1fr_260px]">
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
            <Field label={t('web.support.details')}>
              <textarea
                id="support-details"
                value={message}
                onChange={event => setMessage(event.target.value)}
                rows={5}
                placeholder={t('web.support.describeYourIssueInDetail')}
                className={`${inputClass} min-h-32 resize-y py-3`}
              />
              <small className="mt-2 block text-xs text-slate-500">
                {t('web.support.provideAsMuchInformationAs')}
              </small>
            </Field>
            <div className="mt-5 grid items-center gap-5 md:grid-cols-[1fr_280px]">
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
                className={`cursor-pointer rounded-lg border border-dashed p-4 ${
                  dragging
                    ? 'border-blue-400 bg-blue-500/10'
                    : 'border-[#294260] bg-[#071321]'
                }`}>
                <div className="flex items-center gap-3">
                  <Upload size={20} className="text-blue-300" />
                  <div>
                    <p className="text-xs font-semibold">
                      {t('web.support.dragDropFilesOrClick')}
                    </p>
                    <p className="mt-1 text-[10px] text-slate-500">
                      {t('web.support.max5Files5Mb')}
                    </p>
                  </div>
                </div>
                {files.length ? (
                  <div className="mt-3 flex flex-wrap gap-2">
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
                className="flex h-12 items-center justify-center gap-2 rounded-lg bg-blue-600 text-sm font-bold shadow-lg shadow-blue-600/20 disabled:opacity-50">
                {submitting ? (
                  <Loader2 className="animate-spin" size={17} />
                ) : (
                  <Send size={17} />
                )}{' '}
                {t('web.support.submitRequest')}
              </button>
            </div>
          </div>
          <div className="border-t border-[#17304f] px-6 py-4 text-xs text-slate-500">
            <Lock size={14} className="mr-2 inline" />
            {t('web.support.allRequestsAreHandledSecurely')}
          </div>
        </form>

        <aside className="space-y-5">
          <section className={`${panel} p-5`}>
            <h2 className="flex items-center gap-3 font-black">
              <BookOpen className="text-blue-300" /> {t('web.support.helpResources')}
            </h2>
            <div className="mt-3">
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
          <section id="system-status" className={`${panel} p-5`}>
            <div className="flex items-center">
              <div className="flex-1">
                <h2 className="font-black">{t('web.support.systemStatus')}</h2>
                <p
                  className={`mt-1 text-xs ${
                    operational ? 'text-emerald-400' : 'text-amber-400'
                  }`}>
                  {operational
                    ? t('web.support.allSystemsOperational')
                    : t('web.support.statusCheckInProgress')}
                </p>
              </div>
              <button
                onClick={() => void load()}
                className="text-xs text-blue-400">
                {loading ? (
                  <RefreshCw className="animate-spin" size={15} />
                ) : (
                  t('web.advanced.refresh')
                )}
              </button>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-4">
              {(system?.services || fallbackServices).map(service => (
                <div key={service.id} className="flex gap-2">
                  <span className="grid h-6 w-6 place-items-center rounded-full bg-emerald-500/10 text-emerald-400">
                    <Check size={14} />
                  </span>
                  <span>
                    <b className="block text-[10px]">{service.name}</b>
                    <small className="text-[10px] capitalize text-emerald-400">
                      {service.status}
                    </small>
                  </span>
                </div>
              ))}
            </div>
          </section>
        </aside>
      </div>

      <section ref={recentRef} className={`${panel} overflow-hidden`}>
        <div className="flex items-center gap-3 px-6 py-5">
          <Lock className="text-blue-300" />
          <div className="flex-1">
            <h2 className="font-black">{t('web.support.recentRequests')}</h2>
            <p className="text-xs text-slate-500">
              {t('web.support.trackTheStatusOfYour')}
            </p>
          </div>
          <button onClick={() => void load()} className="text-xs text-blue-400">
            {t('web.activity.viewAll')}
          </button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-200 text-left text-xs">
            <thead className="bg-[#102039] text-slate-400">
              <tr>
                <th className="px-6 py-3">{t('web.support.id')}</th>
                <th className="px-3 py-3">{t('web.support.subject')}</th>
                <th className="px-3 py-3">{t('web.advanced.status')}</th>
                <th className="px-3 py-3">{t('web.support.priority')}</th>
                <th className="px-3 py-3">{t('web.caseOverview.lastUpdated')}</th>
                <th className="px-6 py-3 text-right">{t('web.advanced.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {tickets.slice(0, 8).map(ticket => (
                <tr
                  key={ticket.id}
                  className="border-t border-[#17304f] hover:bg-blue-500/5">
                  <td className="px-6 py-4">{ticketNumber(ticket)}</td>
                  <td className="px-3 py-4 font-medium">
                    {ticket.subject}
                    {ticket.attachmentCount ? (
                      <Paperclip
                        size={12}
                        className="ml-2 inline text-blue-400"
                      />
                    ) : null}
                  </td>
                  <td className="px-3 py-4">
                    <Status value={ticket.status} />
                  </td>
                  <td className="px-3 py-4">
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
                  <td className="px-3 py-4 text-slate-400">
                    {dateTime(ticket.updatedAt)}
                  </td>
                  <td className="px-6 py-4 text-right">
                    <button
                      onClick={() => void openTicket(ticket)}
                      className="rounded-lg border border-[#294260] p-2">
                      <Eye size={15} />
                    </button>
                  </td>
                </tr>
              ))}
              {!tickets.length ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-6 py-12 text-center text-slate-500">
                    {t('web.support.noSupportRequestsYetSubmit')}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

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
  'mt-2 min-h-11 w-full rounded-lg border border-[#294260] bg-[#050e1a] px-3 text-sm text-white outline-none focus:border-blue-500';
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
        className={`grid h-16 w-16 place-items-center rounded-xl ${colors[tone]}`}>
        {icon}
      </span>
      <span className="flex-1">
        <b className="block">{tx(title)}</b>
        <small className="mt-1 block text-sm text-slate-400">{tx(text)}</small>
        <em
          className={`mt-2 block text-xs not-italic ${
            tone === 'purple' ? 'text-purple-400' : 'text-emerald-400'
          }`}>
          {value}
        </em>
      </span>
      <ChevronRight className="text-slate-500" />
    </>
  );
  return href ? (
    <a
      href={href}
      className={`${panel} flex items-center gap-4 p-5 hover:border-blue-500/40`}>
      {content}
    </a>
  ) : (
    <button
      onClick={click}
      className={`${panel} flex items-center gap-4 p-5 text-left hover:border-blue-500/40`}>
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
      className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-white/5">
      <span
        className={`grid h-10 w-10 place-items-center rounded-lg ${colors[tone]}`}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <b className="block text-xs">{tx(title)}</b>
        <small className="block truncate text-[10px] text-slate-500">
          {desc}
        </small>
      </span>
      <ChevronRight size={16} className="text-slate-500" />
    </button>
  );
}
function Field({label, children}: {label: string; children: ReactNode}) {
  const {tx} = useI18n();
  return (
    <label className="mt-5 block text-xs font-semibold">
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
      className={`rounded-full px-3 py-1 text-[10px] font-semibold ${tone}`}>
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
