type DeviceStatsProps = {
  stats: {
    total: number;
    online: number;
    locked: number;
    protected: number;
  };
};

export function DeviceStats({ stats }: DeviceStatsProps) {
  return (
    <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <StatCard label="Total Devices" value={stats.total} tone="slate" />
      <StatCard label="Online" value={stats.online} tone="emerald" />
      <StatCard label="Locked" value={stats.locked} tone="amber" />
      <StatCard label="Wipe Protected" value={stats.protected} tone="sky" />
    </section>
  );
}

type StatCardProps = {
  label: string;
  value: number;
  tone: "slate" | "emerald" | "amber" | "sky";
};

function StatCard({ label, value, tone }: StatCardProps) {
  const toneClass =
    tone === "emerald"
      ? "border-emerald-800 bg-emerald-950/40"
      : tone === "amber"
      ? "border-amber-800 bg-amber-950/30"
      : tone === "sky"
      ? "border-sky-800 bg-sky-950/30"
      : "border-slate-700 bg-slate-900";

  return (
    <article className={`rounded-2xl border p-4 ${toneClass}`}>
      <p className="text-sm text-slate-400">{label}</p>
      <p className="mt-2 text-2xl font-bold text-white">{value}</p>
    </article>
  );
}
