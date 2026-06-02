import {MapPin} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Card, CardContent} from '@/components/ui/card';
import {EmptyState, InfoBox} from './shared-helpers';

type LocationItem = {
  id: string;
  latitude: number;
  longitude: number;
  address?: string | null;
  accuracy?: number | null;
  source: string;
  battery?: number | null;
  network?: string | null;
  createdAt: string;
};

export function LocationTimeline({
  locations,
  onLiveTracking,
}: {
  locations: LocationItem[];
  onLiveTracking?: () => void;
}) {
  const latest = locations[0];

  return (
    <Card className="border-slate-600 bg-slate-900/95">
      <CardContent className="space-y-4 p-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <MapPin className="h-5 w-5 text-cyan-300" />
            <div>
              <p className="text-lg font-bold text-white">Location Timeline</p>
              <p className="text-sm text-slate-100">
                Live GPS/network route history with latest point diagnostics.
              </p>
            </div>
          </div>
          <Button
            variant="outline"
            className="border-cyan-500/40 bg-slate-950 text-cyan-200 hover:bg-slate-900"
            onClick={onLiveTracking}>
            Live Tracking
          </Button>
        </div>

        <div className="grid gap-3 md:grid-cols-4">
          <InfoBox label="Address" value={latest?.address ?? 'Unknown'} />
          <InfoBox
            label="Accuracy"
            value={latest?.accuracy ? `${latest.accuracy}m` : 'N/A'}
          />
          <InfoBox
            label="Battery"
            value={latest?.battery != null ? `${latest.battery}%` : 'N/A'}
          />
          <InfoBox label="Network" value={latest?.network ?? 'N/A'} />
        </div>

        {locations.length === 0 ? (
          <EmptyState text="No location points available for this case." />
        ) : (
          <div className="space-y-3">
            {locations.map(loc => (
              <div
                key={loc.id}
                className="rounded-xl border border-slate-600 bg-slate-950 p-4">
                <p className="text-sm font-semibold text-white">
                  {loc.address ?? 'Unknown address'}
                </p>
                <p className="text-xs text-slate-100">
                  Lat: {loc.latitude} / Lng: {loc.longitude}
                </p>
                <p className="mt-2 text-xs text-slate-300">
                  {new Date(loc.createdAt).toLocaleString()}
                </p>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
