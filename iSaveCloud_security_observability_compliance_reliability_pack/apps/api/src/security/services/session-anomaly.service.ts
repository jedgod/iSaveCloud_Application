import { Injectable } from '@nestjs/common';

@Injectable()
export class SessionAnomalyService {
  detect(input: { lastCountry?: string; currentCountry?: string; lastSeenMinutesAgo?: number; deviceChanged?: boolean }) {
    const impossibleTravel = Boolean(input.lastCountry && input.currentCountry && input.lastCountry !== input.currentCountry && (input.lastSeenMinutesAgo ?? 9999) < 60);
    const deviceAnomaly = Boolean(input.deviceChanged);
    return { impossibleTravel, deviceAnomaly, score: (impossibleTravel ? 60 : 0) + (deviceAnomaly ? 25 : 0) };
  }
}
