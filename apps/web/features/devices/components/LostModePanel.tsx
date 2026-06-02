import {Button} from '@/components/ui/button';

type LostModePanelProps = {
  onEnableLostMode: () => Promise<void> | void;
};

export function LostModePanel({onEnableLostMode}: LostModePanelProps) {
  return (
    <section className="rounded-2xl border border-red-900/60 bg-red-950/20 p-4">
      <h3 className="text-sm font-semibold text-red-200">Lost Mode</h3>
      <p className="mt-2 text-sm text-red-100/90">
        Lock device, increase tracking cadence, and harden wipe protection.
      </p>
      <Button
        className="mt-3"
        variant="secondary"
        onClick={() => void onEnableLostMode()}>
        Device Stolen
      </Button>
    </section>
  );
}
