import { Injectable } from '@nestjs/common';

@Injectable()
export class AdaptiveAuthService {
  assessRisk(input: { ipRisk: number; botScore: number; newDevice: boolean; impossibleTravel: boolean; failedAttempts: number }) {
    let score = input.ipRisk + input.botScore;
    if (input.newDevice) score += 20;
    if (input.impossibleTravel) score += 40;
    score += Math.min(input.failedAttempts * 10, 40);
    return { score: Math.min(score, 100), stepUpRequired: score >= 50, blocked: score >= 90 };
  }
}
