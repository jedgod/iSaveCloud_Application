import { Card, CardContent } from '@/components/ui/card';

export function InfoBox({
  label,
  value,
}: {
  label: string;
  value: string | number;
}) {
  return (
    <div className="rounded-xl border border-slate-600 bg-slate-900 p-3">
      <p className="text-xs uppercase tracking-wide text-slate-200">{label}</p>
      <p className="mt-1 text-sm font-semibold text-white">{value}</p>
    </div>
  );
}

export function EmptyState({ text }: { text: string }) {
  return (
    <Card className="border-slate-600 bg-slate-900/90 text-slate-100">
      <CardContent className="p-4 text-sm">{text}</CardContent>
    </Card>
  );
}
