'use client';

import {useEffect, useMemo, useState} from 'react';
import {
  Ban,
  Clock,
  Copy,
  Download,
  Eye,
  Lock,
  RefreshCcw,
  ShieldCheck,
  Users,
  Building2,
  Share2,
} from 'lucide-react';
import {AppShell} from '@/components/app-shell';
import {Badge} from '@/components/ui/badge';
import {Button} from '@/components/ui/button';
import {Card, CardContent} from '@/components/ui/card';
import {Input} from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {Switch} from '@/components/ui/switch';
import {
  createShare,
  extendShare,
  getShares,
  revokeShare,
  subscribeShareLive,
  subscribeShareSync,
} from '@/lib/secure-sharing-api';
import {emitModuleSync} from '@/lib/module-sync-bus';
import {getEntitlements} from '@/lib/entitlements';
import {GatedButton} from '@/components/auth/gated-button';
import {
  canUseFeature,
  getPreferredPlanFromStorage,
  normalizePlan,
  type Plan,
} from '@/lib/feature-gating';

type ShareRow = {
  id: string;
  shareCode: string;
  resourceName: string;
  recipientEmail: string;
  accessPolicy: string;
  status: string;
  expiresAt: string;
  secureUrl?: string;
  otpRequired: boolean;
  watermark: boolean;
  downloadAllowed: boolean;
  accessCount?: number;
};

type LiveSummary = {
  active: number;
  expired: number;
  revoked: number;
  total: number;
  updatedAt: string;
};

function policyPreset(policy: string) {
  if (policy === 'View + download') {
    return {
      otpRequired: false,
      watermark: false,
      downloadAllowed: true,
      expiresInHours: '48',
    };
  }

  if (policy === 'One-time access') {
    return {
      otpRequired: true,
      watermark: true,
      downloadAllowed: false,
      expiresInHours: '24',
    };
  }

  if (policy === 'OTP required') {
    return {
      otpRequired: true,
      watermark: false,
      downloadAllowed: false,
      expiresInHours: '48',
    };
  }

  return {
    otpRequired: true,
    watermark: true,
    downloadAllowed: false,
    expiresInHours: '48',
  };
}

function inferPolicy(values: {
  otpRequired: boolean;
  watermark: boolean;
  downloadAllowed: boolean;
  expiresInHours: string;
}) {
  if (values.downloadAllowed && !values.otpRequired && !values.watermark) {
    return 'View + download';
  }
  if (
    values.otpRequired &&
    values.watermark &&
    !values.downloadAllowed &&
    values.expiresInHours === '24'
  ) {
    return 'One-time access';
  }
  if (values.otpRequired && !values.downloadAllowed && !values.watermark) {
    return 'OTP required';
  }
  return 'View only + watermark';
}

export default function SharingPage() {
  const [shares, setShares] = useState<ShareRow[]>([]);
  const [live, setLive] = useState<LiveSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [latestCreated, setLatestCreated] = useState<{
    secureUrl: string;
    passcode: string;
  } | null>(null);
  const [plan, setPlan] = useState<Plan>('free');

  const [form, setForm] = useState({
    resourceName: 'Evidence folder',
    resourceType: 'Evidence folder',
    recipientEmail: '',
    accessPolicy: 'View only + watermark',
    expiresInHours: '48',
    otpRequired: true,
    watermark: true,
    downloadAllowed: false,
  });

  async function load() {
    const data = await getShares();
    setShares(data);
  }

  async function refreshNow() {
    setRefreshing(true);
    try {
      await load();
    } finally {
      setRefreshing(false);
    }
  }

  async function submit() {
    setLoading(true);
    try {
      const created = await createShare(form);
      setLatestCreated({
        secureUrl: String(created?.secureUrl ?? ''),
        passcode: String(created?.oneTimePasscode ?? ''),
      });
      setForm(prev => ({...prev, recipientEmail: ''}));
      await load();
    } finally {
      setLoading(false);
    }
  }

  function handlePolicyChange(nextPolicy: string) {
    const preset = policyPreset(nextPolicy);
    const nextForm = {...form, accessPolicy: nextPolicy, ...preset};
    setForm(nextForm);

    emitModuleSync({
      topic: 'access-policy',
      action: 'changed',
      source: 'sharing-page',
      payload: {
        accessPolicy: nextForm.accessPolicy,
        otpRequired: nextForm.otpRequired,
        watermark: nextForm.watermark,
        downloadAllowed: nextForm.downloadAllowed,
        expiresInHours: nextForm.expiresInHours,
      },
    });
  }

  function handleToggleChange(
    field: 'otpRequired' | 'watermark' | 'downloadAllowed',
    value: boolean,
  ) {
    const nextForm = {...form, [field]: value};
    nextForm.accessPolicy = inferPolicy(nextForm);
    setForm(nextForm);

    emitModuleSync({
      topic: 'access-policy',
      action: 'changed',
      source: 'sharing-page',
      payload: {
        accessPolicy: nextForm.accessPolicy,
        otpRequired: nextForm.otpRequired,
        watermark: nextForm.watermark,
        downloadAllowed: nextForm.downloadAllowed,
        expiresInHours: nextForm.expiresInHours,
      },
    });
  }

  function handleExpiryChange(nextExpiry: string) {
    const nextForm = {...form, expiresInHours: nextExpiry};
    nextForm.accessPolicy = inferPolicy(nextForm);
    setForm(nextForm);

    emitModuleSync({
      topic: 'access-policy',
      action: 'changed',
      source: 'sharing-page',
      payload: {
        accessPolicy: nextForm.accessPolicy,
        otpRequired: nextForm.otpRequired,
        watermark: nextForm.watermark,
        downloadAllowed: nextForm.downloadAllowed,
        expiresInHours: nextForm.expiresInHours,
      },
    });
  }

  async function handleRevoke(id: string) {
    await revokeShare(id);
    await load();
  }

  async function handleExtend(id: string) {
    await extendShare(id);
    await load();
  }

  useEffect(() => {
    void load();
    const closeLive = subscribeShareLive(data => {
      setLive(data);
      setSyncing(true);
      void load().finally(() => setSyncing(false));
    });
    const closeSync = subscribeShareSync(() => {
      setSyncing(true);
      void load().finally(() => setSyncing(false));
    });

    return () => {
      closeLive();
      closeSync();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    getEntitlements()
      .then(data => {
        if (cancelled) {
          return;
        }

        setPlan(normalizePlan(data.plan?.id));
      })
      .catch(() => {
        if (!cancelled) {
          setPlan(getPreferredPlanFromStorage());
        }
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const canGenerateShare = canUseFeature(plan, 'sharing:basic');
  const canManageShare = canUseFeature(plan, 'sharing:team');
  const canInviteTeamMember = canUseFeature(plan, 'teams');
  const canUseSharedEvidenceRoom = canUseFeature(plan, 'sharing:team');
  const canUseAgencyExternalShare = canUseFeature(plan, 'sharing:agency');

  useEffect(() => {
    const timer = window.setInterval(() => {
      setSyncing(true);
      void load().finally(() => setSyncing(false));
    }, 30000);

    return () => {
      window.clearInterval(timer);
    };
  }, []);

  const stats = useMemo(() => {
    return {
      active: live?.active ?? shares.filter(s => s.status === 'ACTIVE').length,
      expired:
        live?.expired ?? shares.filter(s => s.status === 'EXPIRED').length,
      revoked:
        live?.revoked ?? shares.filter(s => s.status === 'REVOKED').length,
      total: live?.total ?? shares.length,
    };
  }, [live, shares]);

  return (
    <AppShell
      backgroundClassName="bg-slate-950 text-white"
      contentClassName="mx-auto max-w-7xl space-y-6 p-4 md:p-8">
      <Hero />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Active" value={stats.active} />
        <StatCard label="Expired" value={stats.expired} />
        <StatCard label="Revoked" value={stats.revoked} />
        <StatCard label="Total" value={stats.total} />
      </div>

      <section className="grid gap-6 lg:grid-cols-[0.9fr_1.1fr]">
        <Card className="rounded-3xl border-white/10 bg-white/4 text-white">
          <CardContent className="space-y-4 p-5">
            <h2 className="text-xl font-black">Create Secure Share</h2>

            <Field label="Resource name">
              <Input
                value={form.resourceName}
                onChange={e => setForm({...form, resourceName: e.target.value})}
                className="h-12 rounded-2xl border-slate-300 bg-white text-slate-900 placeholder:text-slate-500 [:-webkit-autofill]:shadow-[inset_0_0_0px_1000px_white] [:-webkit-autofill]:[-webkit-text-fill-color:#0f172a]"
              />
            </Field>

            <Field label="Resource type">
              <Select
                value={form.resourceType}
                onValueChange={value =>
                  setForm({...form, resourceType: value})
                }>
                <SelectTrigger className="h-12 rounded-2xl border-slate-800 bg-[#050918] text-white">
                  <SelectValue placeholder="Select resource type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Evidence folder">
                    Evidence folder
                  </SelectItem>
                  <SelectItem value="Police report">Police report</SelectItem>
                  <SelectItem value="Insurance packet">
                    Insurance packet
                  </SelectItem>
                  <SelectItem value="Ownership proof">
                    Ownership proof
                  </SelectItem>
                  <SelectItem value="Recovery contact">
                    Recovery contact
                  </SelectItem>
                </SelectContent>
              </Select>
            </Field>

            <Field label="Recipient email">
              <Input
                value={form.recipientEmail}
                onChange={e =>
                  setForm({...form, recipientEmail: e.target.value})
                }
                placeholder="name@example.com"
                className="h-12 rounded-2xl border-slate-300 bg-white text-slate-900 placeholder:text-slate-500 [:-webkit-autofill]:shadow-[inset_0_0_0px_1000px_white] [:-webkit-autofill]:[-webkit-text-fill-color:#0f172a]"
              />
            </Field>

            <Field label="Access policy">
              <Select
                value={form.accessPolicy}
                onValueChange={handlePolicyChange}>
                <SelectTrigger className="h-12 rounded-2xl border-slate-800 bg-[#050918] text-white">
                  <SelectValue placeholder="Select policy" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="View only + watermark">
                    View only + watermark
                  </SelectItem>
                  <SelectItem value="View + download">
                    View + download
                  </SelectItem>
                  <SelectItem value="One-time access">
                    One-time access
                  </SelectItem>
                  <SelectItem value="OTP required">OTP required</SelectItem>
                </SelectContent>
              </Select>
            </Field>

            <Field label="Expiry">
              <Select
                value={form.expiresInHours}
                onValueChange={handleExpiryChange}>
                <SelectTrigger className="h-12 rounded-2xl border-slate-800 bg-[#050918] text-white">
                  <SelectValue placeholder="Select expiry" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="24">24 hours</SelectItem>
                  <SelectItem value="48">48 hours</SelectItem>
                  <SelectItem value="168">7 days</SelectItem>
                  <SelectItem value="720">30 days</SelectItem>
                </SelectContent>
              </Select>
            </Field>

            <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-950/40 p-4">
              <ToggleRow
                label="OTP required"
                checked={form.otpRequired}
                onChange={v => handleToggleChange('otpRequired', v)}
              />
              <ToggleRow
                label="Watermark"
                checked={form.watermark}
                onChange={v => handleToggleChange('watermark', v)}
              />
              <ToggleRow
                label="Download allowed"
                checked={form.downloadAllowed}
                onChange={v => handleToggleChange('downloadAllowed', v)}
              />
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <GatedButton
                plan={plan}
                feature="teams"
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900/60 px-3 text-sm font-semibold text-white">
                <Users className="h-4 w-4" />
                Invite Team Member
              </GatedButton>
              <GatedButton
                plan={plan}
                feature="sharing:team"
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900/60 px-3 text-sm font-semibold text-white">
                <Share2 className="h-4 w-4" />
                Shared Evidence Room
              </GatedButton>
              <GatedButton
                plan={plan}
                feature="sharing:agency"
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-900/60 px-3 text-sm font-semibold text-white sm:col-span-2">
                <Building2 className="h-4 w-4" />
                Agency External Share
              </GatedButton>
            </div>

            <Button
              onClick={() => void submit()}
              className="h-12 w-full rounded-2xl bg-cyan-400 font-black text-slate-950 hover:bg-cyan-300"
              disabled={
                !canGenerateShare || loading || !form.recipientEmail.trim()
              }>
              {loading ? 'Generating...' : 'Generate Share'}
            </Button>

            {!canGenerateShare ? (
              <p className="rounded-2xl border border-amber-400/30 bg-amber-500/10 p-3 text-xs text-amber-100">
                Share generation is disabled for your current plan. Upgrade in
                Billing to activate this module.
              </p>
            ) : null}

            {!canInviteTeamMember ||
            !canUseSharedEvidenceRoom ||
            !canUseAgencyExternalShare ? (
              <p className="rounded-2xl border border-slate-700 bg-slate-950/60 p-3 text-xs text-slate-300">
                Team and agency sharing actions unlock progressively: Pro
                enables team collaboration, Enterprise enables agency external
                share.
              </p>
            ) : null}

            {latestCreated ? (
              <div className="rounded-2xl border border-cyan-500/40 bg-cyan-950/20 p-3 text-sm">
                <p className="font-semibold text-cyan-200">
                  Secure share created
                </p>
                <p className="mt-1 text-slate-200">
                  Passcode: {latestCreated.passcode}
                </p>
                <p className="truncate text-slate-300">
                  {latestCreated.secureUrl}
                </p>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card className="rounded-3xl border-white/10 bg-white/4 text-white">
          <CardContent className="space-y-4 p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-black">Active Shares</h2>
              <Button
                variant="outline"
                className="border-slate-700 bg-slate-900/60 text-white"
                onClick={() => void refreshNow()}
                disabled={refreshing}>
                <RefreshCcw className="mr-2 h-4 w-4" />
                {refreshing ? 'Refreshing...' : 'Refresh'}
              </Button>
            </div>

            {syncing ? (
              <p className="rounded-xl border border-cyan-500/30 bg-cyan-950/20 px-3 py-2 text-xs text-cyan-200">
                Syncing live updates across modules...
              </p>
            ) : null}

            {shares.length === 0 ? (
              <p className="rounded-2xl border border-white/10 bg-slate-950/70 p-4 text-sm text-slate-300">
                No secure shares yet. Create a secure share to send evidence,
                recovery files, or ownership documents.
              </p>
            ) : (
              <div className="space-y-4">
                {shares.map(share => (
                  <ShareCard
                    key={share.id}
                    share={share}
                    onRevoke={() => void handleRevoke(share.id)}
                    onExtend={() => void handleExtend(share.id)}
                    canManage={canManageShare}
                  />
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </section>

      <p className="rounded-2xl border border-white/10 bg-slate-950/60 p-4 text-sm text-slate-300">
        All external access is logged with timestamp, recipient, IP address,
        device fingerprint, verification result, and permission policy.
      </p>
    </AppShell>
  );
}

function Hero() {
  return (
    <header className="rounded-4xl border border-white/10 bg-linear-to-br from-cyan-950 via-slate-900 to-blue-950 p-6 md:p-8">
      <p className="text-sm font-bold uppercase tracking-[0.2em] text-cyan-200">
        Zero Trust Sharing
      </p>

      <h1 className="mt-3 text-3xl font-black md:text-5xl">Sharing</h1>

      <p className="mt-3 max-w-3xl text-slate-300">
        Create expiring secure links, data rooms, external recovery shares, and
        permission-controlled document workflows.
      </p>
    </header>
  );
}

function ShareCard({
  share,
  onRevoke,
  onExtend,
  canManage,
}: {
  share: ShareRow;
  onRevoke: () => void;
  onExtend: () => void;
  canManage: boolean;
}) {
  const expired = new Date(share.expiresAt).getTime() < Date.now();
  const currentStatus =
    expired && share.status === 'ACTIVE' ? 'EXPIRED' : share.status;

  return (
    <article className="rounded-3xl border border-white/10 bg-slate-950/70 p-5">
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
        <div>
          <p className="text-lg font-black text-white">{share.resourceName}</p>
          <p className="mt-2 text-sm text-slate-400">
            To: {share.recipientEmail}
          </p>
          <p className="mt-1 text-sm text-slate-400">
            Policy: {share.accessPolicy} • Expires:{' '}
            {new Date(share.expiresAt).toLocaleString()}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {share.otpRequired ? (
              <SecurityBadge
                icon={<Lock className="h-3.5 w-3.5" />}
                label="OTP Required"
              />
            ) : null}
            {share.watermark ? (
              <SecurityBadge
                icon={<ShieldCheck className="h-3.5 w-3.5" />}
                label="Watermarked"
              />
            ) : null}
            {share.downloadAllowed ? (
              <SecurityBadge
                icon={<Download className="h-3.5 w-3.5" />}
                label="Download Allowed"
              />
            ) : (
              <SecurityBadge
                icon={<Ban className="h-3.5 w-3.5" />}
                label="Download Blocked"
              />
            )}
            <SecurityBadge
              icon={<Eye className="h-3.5 w-3.5" />}
              label={`${share.accessCount ?? 0} opens`}
            />
          </div>
        </div>

        <StatusBadge status={currentStatus} />
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          variant="outline"
          className="border-slate-700 bg-slate-900/50 text-slate-100"
          onClick={() =>
            navigator.clipboard.writeText(share.secureUrl ?? share.shareCode)
          }>
          <Copy className="mr-2 h-4 w-4" />
          Copy Link
        </Button>

        <Button
          variant="outline"
          className="border-slate-700 bg-slate-900/50 text-slate-100"
          onClick={onExtend}
          disabled={!canManage}
          title={
            canManage
              ? 'Manage sharing access'
              : 'Upgrade to Pro to manage share lifecycle'
          }>
          <Clock className="mr-2 h-4 w-4" />
          Extend
        </Button>

        <Button
          variant="outline"
          className="border-red-500/40 bg-red-950/30 text-red-200"
          onClick={onRevoke}
          disabled={!canManage}
          title={
            canManage
              ? 'Manage sharing access'
              : 'Upgrade to Pro to manage share lifecycle'
          }>
          <Ban className="mr-2 h-4 w-4" />
          Revoke
        </Button>
      </div>
    </article>
  );
}

function StatusBadge({status}: {status: string}) {
  if (status === 'ACTIVE') {
    return (
      <Badge className="border-emerald-400/40 bg-emerald-400/10 text-emerald-200">
        Active
      </Badge>
    );
  }

  if (status === 'REVOKED') {
    return (
      <Badge className="border-red-400/40 bg-red-500/10 text-red-100">
        Revoked
      </Badge>
    );
  }

  return (
    <Badge className="border-amber-400/40 bg-amber-500/10 text-amber-100">
      Expired
    </Badge>
  );
}

function SecurityBadge({icon, label}: {icon: React.ReactNode; label: string}) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 py-1 text-xs text-slate-200">
      {icon}
      {label}
    </span>
  );
}

function StatCard({label, value}: {label: string; value: string | number}) {
  return (
    <Card className="border-white/10 bg-white/4 text-white">
      <CardContent className="p-4">
        <p className="text-xs uppercase tracking-wider text-slate-400">
          {label}
        </p>
        <p className="mt-1 text-2xl font-black text-cyan-200">{value}</p>
      </CardContent>
    </Card>
  );
}

function Field({label, children}: {label: string; children: React.ReactNode}) {
  return (
    <div>
      <p className="mb-2 text-sm font-bold text-slate-300">{label}</p>
      {children}
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm text-slate-200">{label}</span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
