"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

export function ReportMissingModal({
  open,
  onOpenChange,
  devices,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  devices: any[];
  onSubmit: (payload: any) => Promise<void>;
}) {
  const [deviceId, setDeviceId] = useState("");
  const [type, setType] = useState("STOLEN");
  const [policeCaseNo, setPoliceCaseNo] = useState("");
  const [description, setDescription] = useState("");

  async function submit() {
    await onSubmit({
      deviceId,
      type,
      policeCaseNo,
      description,
    });

    setDeviceId("");
    setPoliceCaseNo("");
    setDescription("");
    onOpenChange(false);
  }

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4">
      <div className="w-full max-w-xl rounded-2xl border border-slate-800 bg-slate-900/95 p-5 text-white shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-lg font-bold">Report Missing/Stolen</h3>
          <Button
            variant="outline"
            className="border-slate-700 bg-slate-950/80 text-slate-200 hover:bg-slate-900"
            onClick={() => onOpenChange(false)}
          >
            Close
          </Button>
        </div>

        <div className="space-y-3">
          <select
            aria-label="Registered device"
            title="Registered device"
            value={deviceId}
            onChange={(e) => setDeviceId(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-white placeholder:text-slate-500"
          >
            <option value="">Select registered device</option>
            {devices.map((device) => (
              <option key={device.id} value={device.id}>
                {device.name} - {device.model ?? device.type}
              </option>
            ))}
          </select>

          <select
            aria-label="Recovery case type"
            title="Recovery case type"
            value={type}
            onChange={(e) => setType(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-white placeholder:text-slate-500"
          >
            <option value="STOLEN">Stolen</option>
            <option value="MISSING">Missing</option>
          </select>

          <input
            value={policeCaseNo}
            onChange={(e) => setPoliceCaseNo(e.target.value)}
            placeholder="Police case number optional"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-white placeholder:text-slate-500"
          />

          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe what happened"
            className="min-h-24 w-full rounded-lg border border-slate-700 bg-slate-950 p-3 text-white placeholder:text-slate-500"
          />

          <Button
            disabled={!deviceId}
            className="w-full bg-cyan-400 text-slate-950 hover:bg-cyan-300"
            onClick={submit}
          >
            Submit Recovery Case
          </Button>
        </div>
      </div>
    </div>
  );
}
