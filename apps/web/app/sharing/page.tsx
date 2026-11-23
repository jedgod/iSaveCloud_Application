"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bell,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  CloudUpload,
  Copy,
  Ellipsis,
  File,
  Folder,
  KeyRound,
  Link2,
  Lock,
  Mail,
  MapPin,
  Plus,
  RefreshCw,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { getCurrentUser } from "@/lib/current-user";
import { getEntitlements } from "@/lib/entitlements";
import { liveRequest } from "@/lib/live-api-client";
import {useI18n} from '@/components/i18n-provider';

type Member = {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  canRecover?: boolean;
  createdAt?: string;
};
type Device = { id: string; status?: string };
type Backup = { id: string; sizeBytes?: number | string; status?: string };
type Share = {
  id: string;
  shareCode: string;
  resourceName: string;
  resourceType?: string;
  recipientEmail?: string;
  accessPolicy?: string;
  status: string;
  expiresAt: string;
  downloadAllowed?: boolean;
  secureUrl?: string;
};
const panel =
  "rounded-xl border border-[#1b3b59] bg-[#07192d] shadow-[0_12px_35px_rgba(0,0,0,.16)]";
const smallButton =
  "rounded-md border border-[#285071] px-3 py-1.5 text-xs font-semibold text-blue-300 hover:border-blue-400 hover:bg-blue-500/10 disabled:opacity-50 xl:py-1";
function formatBytes(value: number) {
  const gb = value / 1024 / 1024 / 1024;
  return gb >= 1
    ? `${gb.toFixed(1)} GB`
    : `${(value / 1024 / 1024).toFixed(0)} MB`;
}
function roleLabel(role: string) {
  const value = role.toLowerCase();
  if (value === "trusted_contact") return "Trusted";
  return value.charAt(0).toUpperCase() + value.slice(1);
}
function apiError(error: unknown) {
  const text = error instanceof Error ? error.message : String(error);
  try {
    return JSON.parse(text)?.error || text;
  } catch {
    return text;
  }
}

export default function FamilyPage(): React.JSX.Element {
  const {t} = useI18n();
  const user = getCurrentUser();
  const [members, setMembers] = useState<Member[]>([]),
    [devices, setDevices] = useState<Device[]>([]),
    [backups, setBackups] = useState<Backup[]>([]),
    [shares, setShares] = useState<Share[]>([]);
  const [plan, setPlan] = useState("free"),
    [loading, setLoading] = useState(true),
    [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null),
    [inviteOpen, setInviteOpen] = useState(false),
    [inviteBusy, setInviteBusy] = useState(false),
    [memberTarget, setMemberTarget] = useState<Member | null>(null),
    [shareTarget, setShareTarget] = useState<Share | null>(null),
    [showAllMembers, setShowAllMembers] = useState(false),
    [showAllShares, setShowAllShares] = useState(false);
  const [invite, setInvite] = useState({ name: "", email: "", role: "member" }),
    [roleDraft, setRoleDraft] = useState("member");
  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    const result = await Promise.allSettled([
      liveRequest<{ members?: Member[] }>("/mobile/family"),
      liveRequest<Device[]>("/devices"),
      liveRequest<Backup[]>("/backups"),
      liveRequest<Share[]>("/secure-sharing"),
      getEntitlements(),
    ]);
    if (result[0].status === "fulfilled")
      setMembers(result[0].value.members || []);
    if (result[1].status === "fulfilled") setDevices(result[1].value);
    if (result[2].status === "fulfilled") setBackups(result[2].value);
    if (result[3].status === "fulfilled") setShares(result[3].value);
    if (result[4].status === "fulfilled")
      setPlan(String(result[4].value.plan?.id || "free").toLowerCase());
    const failed = result.filter((item) => item.status === "rejected").length;
    if (failed)
      setNotice({
        ok: false,
        text: `${failed} family service${
          failed === 1 ? "" : "s"
        } could not be refreshed.`,
      });
    else if (!silent)
      setNotice({ ok: true, text: t('web.sharing.familyWorkspaceSynchronized') });
    setLoading(false);
  }, []);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(true), 60000);
    return () => window.clearInterval(timer);
  }, [load]);
  const activeMembers = members.filter(
      (m) => m.status.toLowerCase() === "active"
    ),
    pendingMembers = members.filter(
      (m) => m.status.toLowerCase() === "pending"
    );
  const seatLimit =
      plan === "enterprise"
        ? 25
        : plan === "pro"
        ? 6
        : plan === "basic"
        ? 4
        : 2,
    usedSeats = 1 + activeMembers.length + pendingMembers.length;
  const statusCounts = useMemo(
    () =>
      shares.reduce((acc, share) => {
        const key = String(share.status || "pending").toLowerCase();
        acc[key] = (acc[key] || 0) + 1;
        return acc;
      }, {} as Record<string, number>),
    [shares]
  );
  const activeShares = statusCounts.active || 0,
    expiredShares = statusCounts.expired || 0,
    revokedShares = statusCounts.revoked || 0,
    pendingShares = Math.max(
      0,
      shares.length - activeShares - expiredShares - revokedShares
    ),
    shareBytes = backups.reduce((sum, b) => sum + Number(b.sizeBytes || 0), 0),
    expiringShares = shares.filter(
      (s) =>
        s.status.toUpperCase() === "ACTIVE" &&
        new Date(s.expiresAt).getTime() - Date.now() < 7 * 86400000
    ).length;
  async function submitInvite() {
    setInviteBusy(true);
    try {
      await liveRequest("/mobile/family/invite", {
        method: "POST",
        body: JSON.stringify(invite),
      });
      setInvite({ name: "", email: "", role: "member" });
      setInviteOpen(false);
      setNotice({ ok: true, text: t('web.sharing.familyInvitationQueuedSuccessfully') });
      await load(true);
    } catch (error) {
      setNotice({ ok: false, text: apiError(error) });
    } finally {
      setInviteBusy(false);
    }
  }
  async function memberAction(kind: "save" | "resend" | "notify" | "remove") {
    if (!memberTarget) return;
    try {
      if (kind === "save")
        await liveRequest(`/mobile/family/${memberTarget.id}`, {
          method: "PATCH",
          body: JSON.stringify({ role: roleDraft }),
        });
      if (kind === "resend")
        await liveRequest(`/mobile/family/${memberTarget.id}/resend`, {
          method: "POST",
          body: "{}",
        });
      if (kind === "notify")
        await liveRequest(`/mobile/family/${memberTarget.id}/notify`, {
          method: "POST",
          body: "{}",
        });
      if (kind === "remove")
        await liveRequest(`/mobile/family/${memberTarget.id}`, {
          method: "DELETE",
        });
      setNotice({
        ok: true,
        text: `Family ${
          kind === "remove" ? "record removed" : "action completed"
        } for ${memberTarget.name}.`,
      });
      setMemberTarget(null);
      await load(true);
    } catch (error) {
      setNotice({ ok: false, text: apiError(error) });
    }
  }
  async function shareAction(kind: "copy" | "extend" | "revoke") {
    if (!shareTarget) return;
    try {
      if (kind === "copy") {
        await navigator.clipboard.writeText(
          `${window.location.origin}/share/${shareTarget.shareCode}`
        );
        setNotice({ ok: true, text: t('web.sharing.secureShareLinkCopied') });
      }
      if (kind === "extend") {
        await liveRequest(`/secure-sharing/${shareTarget.id}/extend`, {
          method: "PATCH",
          body: JSON.stringify({ hours: 48 }),
        });
        setNotice({ ok: true, text: t('web.sharing.shareAccessExtendedBy48') });
      }
      if (kind === "revoke") {
        await liveRequest(`/secure-sharing/${shareTarget.id}/revoke`, {
          method: "PATCH",
        });
        setNotice({ ok: true, text: t('web.sharing.shareAccessRevoked') });
      }
      setShareTarget(null);
      await load(true);
    } catch (error) {
      setNotice({ ok: false, text: apiError(error) });
    }
  }
  const owner: Member = {
      id: "owner",
      name: user.fullName || "Account Owner",
      email: user.email,
      role: "owner",
      status: "active",
    },
    rows = [owner, ...members];
  return (
    <AppShell
      backgroundClassName="bg-[#031426] text-white"
      contentClassName="mx-auto flex max-w-[1600px] flex-col gap-4 p-4 md:px-7 md:py-5 xl:h-screen xl:max-w-none xl:gap-2.5 xl:overflow-hidden xl:px-6 xl:py-3"
    >
      <header className="flex flex-wrap items-center justify-between gap-4 xl:shrink-0 xl:gap-3">
        <div className="flex items-start gap-4 xl:items-center xl:gap-3">
          <Users className="mt-1 h-9 w-9 text-white xl:mt-0 xl:h-7 xl:w-7" />
          <div>
            <h1 className="text-3xl font-black xl:text-xl">{t('nav.family')}</h1>
            <p className="mt-1 text-sm text-slate-300 xl:mt-0 xl:text-xs">
              {t('web.sharing.protectYourFamilyShareSecurely')}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/billing"
            className={`${panel} flex min-w-52 items-center gap-3 px-4 py-2.5 xl:min-w-44 xl:px-3 xl:py-1.5`}
          >
            <Users className="h-7 w-7 text-violet-400 xl:h-5 xl:w-5" />
            <span className="flex-1">
              <b className="block text-xs">{t('web.sharing.familyPlan')}</b>
              <small>
                {usedSeats} / {seatLimit} {t('web.sharing.seatsUsed')}
              </small>
              <i className="mt-2 block h-1 rounded bg-[#1b3b59] xl:mt-1">
                <i
                  className="block h-full rounded bg-green-400"
                  style={{
                    width: `${Math.min(100, (usedSeats / seatLimit) * 100)}%`,
                  }}
                />
              </i>
            </span>
          </Link>
          <button
            onClick={() => setInviteOpen(true)}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-semibold hover:bg-blue-500 xl:h-8 xl:px-3 xl:text-xs"
          >
            <Plus className="h-4 w-4" />
            {t('web.sharing.inviteMember')}
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
          <Link href="/activity" className="relative p-2">
            <Bell className="h-5 w-5" />
            {pendingMembers.length ? (
              <span className="absolute right-0 top-0 grid h-4 w-4 place-items-center rounded-full bg-red-500 text-[9px]">
                {pendingMembers.length}
              </span>
            ) : null}
          </Link>
          <Link href="/support">
            <CircleHelp className="h-5 w-5" />
          </Link>
          <Link href="/settings">
            <Settings className="h-5 w-5" />
          </Link>
        </div>
      </header>
      {notice ? (
        <div
          className={`flex items-center justify-between rounded-lg border px-4 py-2 text-xs xl:shrink-0 xl:py-1 ${
            notice.ok
              ? "xl:hidden border-green-500/25 bg-green-500/10 text-green-200"
              : "border-red-500/30 bg-red-500/10 text-red-200"
          }`}
        >
          <span>{notice.text}</span>
          <button onClick={() => setNotice(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:shrink-0 xl:grid-cols-5 xl:gap-2.5">
        <Metric
          icon={Users}
          label={t('web.sharing.activeMembers')}
          value={`${1 + activeMembers.length} / ${seatLimit}`}
          helper={
            pendingMembers.length
              ? `${pendingMembers.length} pending invitation${
                  pendingMembers.length === 1 ? "" : "s"
                }`
              : t('web.sharing.noPendingInvitations')
          }
          tone="blue"
        />
        <Metric
          icon={ShieldCheck}
          label={t('web.protection.protectedDevices')}
          value={String(devices.length)}
          helper={t('web.sharing.allEnrolledFamilyDevices')}
          tone="green"
        />
        <Metric
          icon={Folder}
          label={t('web.sharing.backupsShared')}
          value={String(backups.length)}
          helper={`${formatBytes(shareBytes)} total`}
          tone="blue"
        />
        <Metric
          icon={ShieldAlert}
          label={t('web.sharing.expiringShares')}
          value={String(expiringShares)}
          helper={
            expiringShares ? t('web.sharing.requiresAttention') : t('web.sharing.noUrgentExpirations')
          }
          tone="red"
        />
        <Metric
          icon={KeyRound}
          label={t('web.sharing.encryptedShares')}
          value={String(activeShares)}
          helper={t('web.sharing.zeroKnowledgeAccess')}
          tone="green"
        />
      </section>
      <section className="grid gap-4 xl:min-h-0 xl:flex-1 xl:grid-cols-[1.18fr_1fr] xl:gap-2.5">
        <div className="flex min-h-0 flex-col gap-4 xl:gap-2.5">
          <section className={`${panel} flex flex-col overflow-hidden xl:min-h-0 xl:flex-1`}>
            <PanelTitle
              title={t('web.sharing.familyMembers')}
              action={() => setShowAllMembers((v) => !v)}
            />
            <div className="overflow-x-auto xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
              <table className="w-full min-w-[720px] text-left text-xs xl:min-w-0">
                <thead className="sticky top-0 z-10 bg-[#07192d] text-slate-400">
                  <tr>
                    {[
                      "Member",
                      "Role",
                      "Devices",
                      "Backups",
                      "Status",
                      "Actions",
                    ].map((v) => (
                      <th
                        className={`px-4 py-3 font-medium xl:px-3 xl:py-1.5 ${
                          v === "Devices" || v === "Backups"
                            ? "xl:hidden 2xl:table-cell"
                            : ""
                        }`}
                        key={v}
                      >
                        {v}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(showAllMembers ? rows : rows.slice(0, 10)).map((member) => (
                    <tr key={member.id} className="border-t border-[#183751]">
                      <td className="px-4 py-2 xl:px-3 xl:py-1">
                        <span className="flex items-center gap-3 xl:gap-2">
                          <Avatar name={member.name} />
                          <span>
                            <b className="block">{member.name}</b>
                            <small className="text-slate-400">
                              {member.email}
                            </small>
                          </span>
                        </span>
                      </td>
                      <td className="px-4 py-2 xl:px-3 xl:py-1">
                        <Role role={member.role} />
                      </td>
                      <td className="px-4 py-2 text-center xl:hidden 2xl:table-cell">
                        {member.id === "owner" ? devices.length : "—"}
                      </td>
                      <td className="px-4 py-2 text-center xl:hidden 2xl:table-cell">
                        {member.id === "owner" ? (
                          <>
                            <b>{backups.length}</b>
                            <small className="block text-slate-400">
                              {formatBytes(shareBytes)}
                            </small>
                          </>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td
                        className={`px-4 py-2 xl:px-3 xl:py-1 ${
                          member.status === "pending"
                            ? "text-amber-400"
                            : "text-green-400"
                        }`}
                      >
                        ●{" "}
                        {member.status === "pending"
                          ? t('web.sharing.invitationPending')
                          : t('web.advanced.protected')}
                      </td>
                      <td className="px-4 py-2 xl:px-3 xl:py-1">
                        {member.id === "owner" ? (
                          <Link className={smallButton} href="/settings">
                            {t('web.protection.manage')}
                          </Link>
                        ) : member.status === "pending" ? (
                          <span className="flex gap-1">
                            <button
                              className={smallButton}
                              onClick={() => {
                                setMemberTarget(member);
                                setRoleDraft(member.role);
                              }}
                            >
                              {t('web.advanced.actions')}
                            </button>
                          </span>
                        ) : (
                          <span className="flex gap-2">
                            <button
                              className={smallButton}
                              onClick={() => {
                                setMemberTarget(member);
                                setRoleDraft(member.role);
                              }}
                            >
                              <Ellipsis className="h-4 w-4" />
                            </button>
                            <button
                              className={smallButton}
                              onClick={() => {
                                setMemberTarget(member);
                                setRoleDraft(member.role);
                              }}
                            >
                              <Mail className="h-4 w-4" />
                            </button>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className={`${panel} flex flex-col overflow-hidden xl:min-h-0 xl:flex-1`}>
            <PanelTitle
              title={t('web.sharing.activeFamilyShares')}
              action={() => setShowAllShares((v) => !v)}
            />
            <div className="overflow-x-auto xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
              <table className="w-full min-w-[720px] text-left text-xs xl:min-w-0">
                <thead className="sticky top-0 z-10 bg-[#07192d] text-slate-400">
                  <tr>
                    {[
                      "Name",
                      "Type",
                      "Shared With",
                      "Permission",
                      "Expires",
                      "Status",
                      "Actions",
                    ].map((v) => (
                      <th
                        className={`px-4 py-3 font-medium xl:px-3 xl:py-1.5 ${
                          v === "Type" ? "xl:hidden 2xl:table-cell" : ""
                        }`}
                        key={v}
                      >
                        {v}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(showAllShares ? shares : shares.slice(0, 10)).map(
                    (share) => (
                      <tr className="border-t border-[#183751]" key={share.id}>
                        <td className="px-4 py-3 xl:px-3 xl:py-1.5">
                          <span className="flex gap-3 xl:gap-2">
                            {share.resourceType
                              ?.toLowerCase()
                              .includes("folder") ? (
                              <Folder className="h-5 w-5 text-amber-400" />
                            ) : (
                              <File className="h-5 w-5 text-slate-200" />
                            )}
                            <span>
                              <b className="block max-w-[200px] truncate xl:max-w-[150px] 2xl:max-w-[260px]">{share.resourceName}</b>
                              <small className="block text-slate-400">
                                {share.resourceType || t('web.sharing.fileShare')}
                              </small>
                            </span>
                          </span>
                        </td>
                        <td className="px-4 py-3 xl:hidden 2xl:table-cell">{t('web.files.encrypted')}</td>
                        <td className="px-4 py-3 xl:px-3 xl:py-1.5">
                          {share.recipientEmail || t('nav.family')}
                        </td>
                        <td className="px-4 py-3 xl:px-3 xl:py-1.5">
                          {share.accessPolicy || t('web.sharing.viewOnly')}
                        </td>
                        <td className="px-4 py-3 xl:px-3 xl:py-1.5">
                          {new Date(share.expiresAt).toLocaleDateString()}
                        </td>
                        <td
                          className={`px-4 py-3 xl:px-3 xl:py-1.5 ${
                            share.status === "ACTIVE"
                              ? "text-green-400"
                              : "text-amber-400"
                          }`}
                        >
                          {roleLabel(share.status)}
                        </td>
                        <td className="px-4 py-3 xl:px-3 xl:py-1.5">
                          <span className="flex gap-1">
                            <button
                              className={smallButton}
                              onClick={() => {
                                setShareTarget(share);
                              }}
                            >
                              <Link2 className="h-4 w-4" />
                            </button>
                            <button
                              className={smallButton}
                              onClick={() => setShareTarget(share)}
                            >
                              <Ellipsis className="h-4 w-4" />
                            </button>
                          </span>
                        </td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
              {!shares.length ? (
                <p className="p-8 text-center text-sm text-slate-400 xl:p-4">
                  {t('web.sharing.noFamilySharesYetCreate')}{" "}
                  <Link href="/files" className="text-blue-400">
                    {t('nav.files')}
                  </Link>
                  .
                </p>
              ) : null}
            </div>
          </section>
        </div>
        <div className="flex min-h-0 flex-col gap-4 xl:gap-2.5">
          <ShareOverview
            total={shares.length}
            active={activeShares}
            expired={expiredShares}
            revoked={revokedShares}
            pending={pendingShares}
            onView={() => setShowAllShares(true)}
          />
          <Features />
        </div>
      </section>
      <footer
        className={`${panel} flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs text-slate-400 xl:shrink-0 xl:px-4 xl:py-1.5 xl:text-[11px]`}
      >
        <span>
          <Shield className="mr-2 inline h-4 w-4 text-violet-400" />
          {t('web.sharing.allFamilyDataIsEnd')}
        </span>
        <Link href="/support" className="text-blue-400">
          {t('web.sharing.learnMoreAboutFamilyProtection')}
        </Link>
      </footer>
      {inviteOpen ? (
        <Modal title={t('web.sharing.inviteFamilyMember')} close={() => setInviteOpen(false)}>
          <label>
            {t('web.files.name')}
            <input
              value={invite.name}
              onChange={(e) => setInvite({ ...invite, name: e.target.value })}
            />
          </label>
          <label>
            {t('web.registerDevice.email')}
            <input
              type="email"
              value={invite.email}
              onChange={(e) => setInvite({ ...invite, email: e.target.value })}
            />
          </label>
          <label>
            {t('web.sharing.role')}
            <select
              value={invite.role}
              onChange={(e) => setInvite({ ...invite, role: e.target.value })}
            >
              <option value="member">{t('web.sharing.member')}</option>
              <option value="admin">{t('web.sharing.admin')}</option>
              <option value="viewer">{t('web.sharing.viewer')}</option>
              <option value="trusted_contact">{t('web.sharing.trustedContact')}</option>
            </select>
          </label>
          <button
            disabled={inviteBusy || !invite.name || !invite.email}
            onClick={() => void submitInvite()}
            className="mt-4 w-full rounded-lg bg-blue-600 py-2.5 font-semibold disabled:opacity-50"
          >
            {inviteBusy ? t('web.sharing.sending') : t('web.sharing.sendSecureInvitation')}
          </button>
        </Modal>
      ) : null}
      {memberTarget ? (
        <Modal
          title={
            memberTarget.status === "pending"
              ? t('web.sharing.pendingInvitation')
              : t('web.sharing.manageFamilyMember')
          }
          close={() => setMemberTarget(null)}
        >
          <p className="mb-4 text-sm text-slate-300">
            {memberTarget.name}
            <small className="block text-slate-500">{memberTarget.email}</small>
          </p>
          <label>
            {t('web.sharing.role')}
            <select
              value={roleDraft}
              onChange={(e) => setRoleDraft(e.target.value)}
            >
              <option value="admin">{t('web.sharing.admin')}</option>
              <option value="member">{t('web.sharing.member')}</option>
              <option value="viewer">{t('web.sharing.viewer')}</option>
              <option value="trusted_contact">{t('web.sharing.trustedContact')}</option>
            </select>
          </label>
          <div className="mt-4 grid grid-cols-2 gap-2">
            {memberTarget.status === "pending" ? (
              <button
                className={smallButton}
                onClick={() => void memberAction("resend")}
              >
                {t('web.sharing.resendInvite')}
              </button>
            ) : (
              <>
                <button
                  className={smallButton}
                  onClick={() => void memberAction("save")}
                >
                  {t('web.sharing.saveRole')}
                </button>
                <button
                  className={smallButton}
                  onClick={() => void memberAction("notify")}
                >
                  {t('web.sharing.sendNotice')}
                </button>
              </>
            )}
            <button
              className="rounded border border-red-500/50 px-3 py-2 text-xs text-red-300"
              onClick={() => void memberAction("remove")}
            >
              {memberTarget.status === "pending"
                ? t('web.sharing.cancelInvite')
                : t('web.sharing.removeMember')}
            </button>
          </div>
        </Modal>
      ) : null}
      {shareTarget ? (
        <Modal title={t('web.sharing.manageSecureShare')} close={() => setShareTarget(null)}>
          <p className="mb-4 text-sm">
            {shareTarget.resourceName}
            <small className="block text-slate-500">
              {shareTarget.recipientEmail}
            </small>
          </p>
          <div className="grid gap-2">
            <button
              className={smallButton}
              onClick={() => void shareAction("copy")}
            >
              <Copy className="mr-2 inline h-4 w-4" />
              {t('web.sharing.copySecureLink')}
            </button>
            <button
              className={smallButton}
              onClick={() => void shareAction("extend")}
            >
              <RefreshCw className="mr-2 inline h-4 w-4" />
              {t('web.sharing.extend48Hours')}
            </button>
            <button
              className="rounded border border-red-500/50 px-3 py-2 text-xs text-red-300"
              onClick={() => void shareAction("revoke")}
            >
              {t('web.sharing.revokeShare')}
            </button>
          </div>
        </Modal>
      ) : null}
    </AppShell>
  );
}

function Metric({
  icon: Icon,
  label,
  value,
  helper,
  tone,
}: {
  icon: any;
  label: string;
  value: string;
  helper: string;
  tone: string;
}) {
  const color =
    tone === "green"
      ? "bg-green-500/10 text-green-400"
      : tone === "red"
      ? "bg-red-500/10 text-red-400"
      : "bg-blue-500/10 text-blue-400";
  return (
    <article className={`${panel} flex items-center gap-4 p-4 xl:gap-3 xl:px-3 xl:py-2`}>
      <span
        className={`grid h-14 w-14 shrink-0 place-items-center rounded-full border border-current/20 xl:h-10 xl:w-10 ${color}`}
      >
        <Icon className="h-7 w-7 xl:h-5 xl:w-5" />
      </span>
      <span className="min-w-0">
        <small className="block truncate uppercase tracking-wide text-slate-400 xl:text-[10px]">
          {label}
        </small>
        <b className="mt-1 block text-2xl xl:mt-0 xl:text-xl xl:leading-tight">{value}</b>
        <small
          className={
            "block truncate xl:text-[11px] " + (tone === "red"
              ? "text-red-400"
              : tone === "green"
              ? "text-green-400"
              : "text-blue-400")
          }
        >
          {helper}
        </small>
      </span>
    </article>
  );
}
function PanelTitle({ title, action }: { title: string; action: () => void }) {
  const {t} = useI18n();
  return (
    <div className="flex items-center justify-between border-b border-[#183751] px-4 py-3 xl:shrink-0 xl:px-3 xl:py-2">
      <h2 className="font-bold xl:text-sm">{title}</h2>
      <button className={smallButton} onClick={action}>
        {t('web.activity.viewAll')}
      </button>
    </div>
  );
}
function Avatar({ name }: { name: string }) {
  return (
    <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-linear-to-br from-blue-500 to-violet-500 font-bold xl:h-7 xl:w-7 xl:text-xs">
      {name
        .split(/\s+/)
        .slice(0, 2)
        .map((v) => v[0])
        .join("")
        .toUpperCase()}
    </span>
  );
}
function Role({ role }: { role: string }) {
  const tone =
    role === "owner"
      ? "border-violet-500/50 text-violet-300"
      : role === "admin"
      ? "border-blue-500/50 text-blue-300"
      : "border-emerald-500/50 text-emerald-300";
  return (
    <span className={`rounded border px-2 py-1 ${tone}`}>
      {roleLabel(role)}
    </span>
  );
}
function ShareOverview({
  total,
  active,
  expired,
  revoked,
  pending,
  onView,
}: {
  total: number;
  active: number;
  expired: number;
  revoked: number;
  pending: number;
  onView: () => void;
}) {
  const {t} = useI18n();
  const pct = (n: number) => (total ? Math.round((n / total) * 100) : 0);
  const a = pct(active),
    e = pct(expired),
    r = pct(revoked);
  return (
    <section className={`${panel} p-4 xl:shrink-0 xl:p-3`}>
      <div className="flex justify-between">
        <h2 className="font-bold xl:text-sm">{t('web.sharing.shareOverview')}</h2>
        <button className={smallButton} onClick={onView}>
          {t('web.activity.viewAll')}
        </button>
      </div>
      <div className="mt-5 flex flex-col items-center gap-8 sm:flex-row xl:mt-2 xl:gap-5">
        <div
          className="grid h-40 w-40 shrink-0 place-items-center rounded-full p-5 xl:h-24 xl:w-24 xl:p-3"
          style={{
            background: `conic-gradient(#22c55e 0 ${a}%,#f59e0b ${a}% ${
              a + e
            }%,#ef4444 ${a + e}% ${a + e + r}%,#2574ff ${a + e + r}% 100%)`,
          }}
        >
          <div className="grid h-full w-full place-items-center rounded-full bg-[#07192d] text-center">
            <span>
              <b className="text-3xl xl:text-xl xl:leading-none">{total}</b>
              <small className="block text-slate-400 xl:text-[10px]">{t('web.sharing.totalShares')}</small>
            </span>
          </div>
        </div>
        <div className="w-full space-y-4 text-xs xl:space-y-1.5">
          <Legend
            color="bg-green-500"
            label={t('web.backup.active')}
            value={`${active} (${pct(active)}%)`}
          />
          <Legend
            color="bg-amber-500"
            label={t('web.sharing.expired')}
            value={`${expired} (${pct(expired)}%)`}
          />
          <Legend
            color="bg-red-500"
            label={t('web.sharing.revoked')}
            value={`${revoked} (${pct(revoked)}%)`}
          />
          <Legend
            color="bg-blue-500"
            label={t('web.advanced.pending')}
            value={`${pending} (${pct(pending)}%)`}
          />
        </div>
      </div>
      <div className="mt-5 grid grid-cols-3 gap-3 xl:mt-2 xl:gap-2">
        <Mini icon={Lock} label={t('web.sharing.secureRooms')} value={String(active)} />
        <Mini
          icon={CloudUpload}
          label={t('web.sharing.externalShares')}
          value={String(total)}
        />
        <Mini icon={Link2} label={t('web.sharing.linksGenerated')} value={String(total)} />
      </div>
    </section>
  );
}
function Legend({
  color,
  label,
  value,
}: {
  color: string;
  label: string;
  value: string;
}) {
  return (
    <p className="flex items-center">
      <i className={`mr-3 h-2.5 w-2.5 rounded-full ${color}`} />
      <span className="text-slate-400">{label}</span>
      <b className="ml-auto">{value}</b>
    </p>
  );
}
function Mini({
  icon: Icon,
  label,
  value,
}: {
  icon: any;
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-lg border border-[#1b3b59] p-3 xl:px-2 xl:py-1.5">
      <Icon className="mb-2 h-6 w-6 text-violet-400 xl:mb-0.5 xl:h-4 xl:w-4" />
      <small className="block truncate text-slate-400 xl:text-[10px]">{label}</small>
      <b className="block text-lg xl:text-base xl:leading-tight">{value}</b>
    </div>
  );
}
function Features() {
  const {t} = useI18n();
  const rows = [
    [
      Users,
      t('web.sharing.sharedEncryptedBackups'),
      t('web.sharing.shareAndRestoreFamilyDevice'),
      "/backup",
    ],
    [
      ShieldAlert,
      "Emergency Access",
      t('web.sharing.grantTrustedAccessInCritical'),
      "/recovery",
    ],
    [
      MapPin,
      "Location Sharing",
      t('web.sharing.shareRealTimeDeviceLocations'),
      "/devices",
    ],
    [
      File,
      t('web.sharing.familyActivityFeeds'),
      t('web.sharing.stayInformedAboutImportantSecurity'),
      "/activity",
    ],
    [
      ShieldCheck,
      "Recovery Contacts",
      t('web.sharing.manageTrustedContactsForAccount'),
      "/settings",
    ],
  ] as const;
  return (
    <section className={`${panel} flex flex-col p-4 xl:min-h-0 xl:flex-1 xl:p-3`}>
      <h2 className="font-bold xl:shrink-0 xl:text-sm">{t('web.sharing.familyProtectionFeatures')}</h2>
      <div className="mt-3 divide-y divide-[#183751] xl:mt-1 xl:min-h-0 xl:flex-1 xl:overflow-y-auto">
        {rows.map(([Icon, title, copy, href]) => (
          <Link
            href={href}
            className="flex items-center gap-3 py-3 xl:gap-2 xl:py-1.5"
            key={title}
          >
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-violet-500/20 text-violet-300 xl:h-7 xl:w-7">
              <Icon className="h-5 w-5 xl:h-4 xl:w-4" />
            </span>
            <span className="flex-1">
              <b className="text-xs">{title}</b>
              <small className="block text-slate-400 xl:hidden 2xl:block">{copy}</small>
            </span>
            <b className="text-xs text-green-400">{t('web.backendControls.enabled')}</b>
            <ChevronRight className="h-4 w-4" />
          </Link>
        ))}
      </div>
    </section>
  );
}
function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/70 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className={`${panel} w-full max-w-md p-5`}>
        <div className="mb-5 flex justify-between">
          <h2 className="text-xl font-bold">{title}</h2>
          <button onClick={close}>
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-4 [&_input]:mt-1 [&_input]:w-full [&_input]:rounded-lg [&_input]:border [&_input]:border-[#285071] [&_input]:bg-[#041426] [&_input]:p-2.5 [&_select]:mt-1 [&_select]:w-full [&_select]:rounded-lg [&_select]:border [&_select]:border-[#285071] [&_select]:bg-[#041426] [&_select]:p-2.5 [&_label]:block [&_label]:text-xs [&_label]:font-semibold">
          {children}
        </div>
      </div>
    </div>
  );
}
